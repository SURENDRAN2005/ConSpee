"""Train local practice prototypes from scratch. No user/database reads or network calls."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parents[1]


class Fusion(nn.Module):
    def __init__(self):
        super().__init__()
        self.proj = nn.ModuleList(nn.Linear(n, 128) for n in (256, 64, 64, 64))
        self.gate = nn.Sequential(nn.Linear(516, 32), nn.Tanh(), nn.Linear(32, 4))
        self.norm = nn.LayerNorm(128)

    def forward(self, inputs, mask):
        xs = inputs.split((256, 64, 64, 64), dim=-1)
        h = torch.stack([p(x).tanh() for p, x in zip(self.proj, xs)], 1)
        h = h * mask.unsqueeze(-1)
        logits = self.gate(torch.cat([h.flatten(1), mask.float()], -1))
        alpha = logits.masked_fill(~mask, -1e9).softmax(-1) * mask
        z = self.norm((h * alpha.unsqueeze(-1)).sum(1))
        return z * mask.any(-1, keepdim=True), alpha


class ScenarioRanker(nn.Module):
    def __init__(self):
        super().__init__()
        self.scenario = nn.Embedding(6, 32)
        self.mlp = nn.Sequential(nn.Linear(160, 128), nn.ReLU(), nn.Linear(128, 64),
                                 nn.ReLU(), nn.Linear(64, 1))

    def forward(self, z):
        emb = self.scenario.weight.expand(len(z), -1, -1)
        return self.mlp(torch.cat([z[:, None].expand(-1, 6, -1), emb], -1)).squeeze(-1)


class Controller(nn.Module):
    def __init__(self):
        super().__init__()
        self.gru = nn.GRUCell(28, 8)
        self.head = nn.Sequential(nn.Linear(8, 32), nn.ReLU(), nn.Linear(32, 4))

    def forward(self, transitions):
        h, logits = None, []
        for row in transitions.unbind(1):
            h = self.gru(row, h)
            logits.append(self.head(h))
        return torch.stack(logits, 1), h


class Questions(nn.Module):
    def __init__(self, size):
        super().__init__()
        self.word = nn.Embedding(size, 256)
        self.position = nn.Embedding(32, 256)
        self.state = nn.Linear(128, 256)
        self.context = nn.ModuleList(nn.Embedding(n, 256) for n in (6, 3, 6, 7))
        self.layers = nn.ModuleList(nn.TransformerDecoderLayer(
            256, 4, dim_feedforward=384, dropout=0, batch_first=True) for _ in range(4))
        self.out = nn.Linear(256, size)

    def forward(self, z, context, ids):
        steps = torch.arange(ids.size(1), device=ids.device)
        x = self.word(ids) + self.position(steps)
        memory = torch.stack([self.state(z)] + [
            emb(context[:, i]) for i, emb in enumerate(self.context)], 1)
        causal = steps[None, :] > steps[:, None]
        for layer in self.layers:
            x = layer(x, memory, tgt_mask=causal)
        return self.out(x)


def export(model, name, folder):
    offset, index = 0, {}
    with (folder / (name + '.f16')).open('wb') as file:
        for key, t in model.state_dict().items():
            if not t.isfinite().all():
                raise ValueError(key)
            index[key] = [offset, *t.shape]
            t.cpu().numpy().astype('<f2').tofile(file)
            offset += t.numel()
    return dict(index=index, size=offset)


def train(folder, steps):
    torch.manual_seed(173)
    torch.set_num_threads(min(4, torch.get_num_threads()))
    data = json.loads(subprocess.check_output(['node', 'build/samples.mjs'], cwd=ROOT))
    fusion, ranking, control = Fusion(), ScenarioRanker(), Controller()
    model = nn.ModuleDict(dict(fusion=fusion, ranking=ranking, control=control))
    inputs, masks, teacher, scores = map(torch.tensor, zip(*data['profiles']))
    target = teacher.masked_fill(~masks, -1e9).softmax(-1) * masks
    pairs = scores[:, :, None] > scores[:, None, :]
    transitions = torch.tensor([[x[0] for x in seq] for seq in data['sequences']])
    labels = torch.tensor([[x[1] for x in seq] for seq in data['sequences']])
    opt = torch.optim.AdamW(model.parameters(), lr=0.004)
    for _ in range(350):
        i = torch.randint(len(inputs), (80,))
        j = torch.randint(len(labels), (128,))
        z, weights = fusion(inputs[i], masks[i])
        logits = ranking(z)
        rank_loss = F.softplus(logits[:, None, :] - logits[:, :, None])[pairs[i]].mean()
        actions, _ = control(transitions[j])
        loss = (10 * F.mse_loss(weights, target[i]) + rank_loss +
                F.cross_entropy(actions.flatten(0, 1), labels[j].flatten()))
        opt.zero_grad()
        loss.backward()
        opt.step()
    print('Synthetic multi-task training loss', loss.item(), flush=True)
    contexts, texts = zip(*data['questions'])
    vocab = ['<pad>', '<start>', '<end>'] + sorted(set(w for text in texts for w in text))
    token = {w: i for i, w in enumerate(vocab)}
    rows = [torch.tensor([1, *[token[w] for w in text], 2]) for text in texts]
    ids = nn.utils.rnn.pad_sequence(rows, batch_first=True)
    contexts = torch.tensor(contexts)
    decoder = Questions(len(vocab))
    states = fusion(inputs, masks)[0].detach()
    # Match examples to profiles with the same role, including unspecified roles.
    role = inputs[:, 320:325]
    role_id = torch.where(role.sum(1) > 0, role.argmax(1), 5)
    pools = [(role_id == k).nonzero().flatten() for k in range(6)]
    opt = torch.optim.AdamW(decoder.parameters(), lr=0.0008)
    for step in range(steps):
        i = torch.randint(len(ids), (16,))
        z = torch.stack([states[pools[k][torch.randint(len(pools[k]), ())]]
                         for k in contexts[i, 2].tolist()])
        pred = decoder(z, contexts[i], ids[i, :-1])
        loss = F.cross_entropy(pred.transpose(1, 2), ids[i, 1:], ignore_index=0)
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(decoder.parameters(), 1)
        opt.step()
        if (step + 1) % 50 == 0:
            print('Question step', step + 1, 'training cross entropy', loss.item(), flush=True)
    with torch.no_grad():
        z, alpha = fusion(inputs[:1], masks[:1])
        decisions, h = control(transitions[:1, :1])
        first = decoder(z, contexts[:1], ids[:1, :1])
        reference = dict(inputs=inputs[0].tolist(), mask=masks[0].tolist(), z=z[0].tolist(),
                         alpha=alpha[0].tolist(), scores=ranking(z)[0].sigmoid().tolist(),
                         row=transitions[0, 0].tolist(), h=h[0].tolist(),
                         actions=decisions[0, 0].tolist(), context=contexts[0].tolist(),
                         first=first[0, 0].tolist())
    folder.mkdir(exist_ok=True, parents=True)
    manifest = dict(personal=export(model, 'personal', folder),
                    questions=export(decoder, 'questions', folder), vocab=vocab)
    (folder / 'weights.js').write_text('export default ' + json.dumps(manifest) + '\n', encoding='utf8')
    (ROOT / 'tests' / 'personal-reference.json').write_text(json.dumps(reference) + '\n', encoding='utf8')
    print('Exported', len(rows), 'authored examples and', len(vocab), 'tokens', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--steps', type=int, default=400)
    args = parser.parse_args()
    if args.steps < 1:
        parser.error('Use at least one decoder training step')
    train(ROOT / 'dist', args.steps)
