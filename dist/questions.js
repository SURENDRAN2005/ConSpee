import { rooms } from './rooms.js'

// Only the topic index is passed on. The speaker's words never enter a prompt or a saved summary.
const topics = [
  [/\b(projects?|assignments?|research|prototype|app)\b/i, 'your project'],
  [/\b(team|teams|teammates?|colleagues?|group)\b/i, 'your team'],
  [/\b(books?|reading|novels?|story)\b/i, 'the book or story'],
  [/\b(hobby|hobbies|music|sports?|cricket|football|games?|art)\b/i, 'your hobby'],
  [/\b(learn\w*|classes|class|school|college|education|study|course)\b/i, 'what you learned'],
  [/\b(job|work|career|internship|office)\b/i, 'your work'],
]
export const topicOf = text => 1 + topics.findIndex(([pattern]) => pattern.test(text))
export const topicCount = topics.length + 1
const audience = ['a friend', 'your class', 'the interviewer', 'the audience', 'your team', 'the group on the call']
const subjects = ['a recent assignment', 'a skill you want to use', 'a recent task',
  'a lesson you enjoyed teaching', 'a personal goal', 'something you enjoy']
const variants = [
  ['Tell * one thing about #.', 'What would you like * to know about #?', 'Share a short detail about # with *.'],
  ['Describe # to * with an example.', 'How would you explain # to *?', 'Tell * what surprised you about #.'],
  ['Explain to * why # matters and give two reasons.', 'How would you answer a difficult question from * about #?', 'Persuade * to try an idea connected to # and explain why.'],
]
export function candidates(room, level, role, topic = 0) {
  const subject = topics[topic - 1]?.[1] || subjects[role] || subjects.at(-1)
  const custom = variants[level].map(s => s.replace('*', audience[room]).replace('#', subject))
  if (room === 2 && role === 0 && level === 1 && (!topic || topic === 1))
    custom.push('Tell me about your final-year project.')
  if (room === 2 && level === 2 && topic === 1)
    custom.push('Explain how your project solves a real-world problem.')
  return topic ? custom : [...custom, ...rooms[room].prompts[level]]
}
export function validQuestion(text, allowed, level) {
  return typeof text === 'string' && allowed.includes(text) &&
    /^[A-Z][a-zA-Z ,'-]+[.?]$/.test(text) && text.split(' ').length <= [18, 20, 25][level]
}
export const tokens = text => text.match(/[A-Za-z'-]+|[.,?]/g) || []
