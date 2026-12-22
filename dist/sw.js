const cacheName="conspee-fc8f817a8a3cfd", main=["./ai/index.js","./ai/prompts/qa-prompts.js","./ai/prompts/qg-prompts.js","./ai/services/ConversationManager.js","./ai/services/QuestionAnsweringService.js","./ai/services/QuestionGenerationService.js","./ai/services/SpeechInputAdapter.js","./ai/services/TextToSpeechService.js","./ai/utils/model-cache.js","./ai/utils/question-validator.js","./app.js","./audio.js","./brand.svg","./checkin.js","./coach.js","./dsp.js","./features.js","./icon-192.png","./icon-512.png","./icon-safe.png","./images/check-in.webp","./images/practice-rooms.webp","./images/progress.webp","./images/speech-check.webp","./images/studio.webp","./index.html","./inference.js","./jakarta.woff2","./manifest.webmanifest","./photos.js","./questions.js","./report.js","./rooms.js","./software.js","./style.css","./symbols.js","./tap.js","./weights.js"], assets=["./ai/index.js","./ai/models/kitten-tts-loader.js","./ai/models/smollm-loader.js","./ai/prompts/qa-prompts.js","./ai/prompts/qg-prompts.js","./ai/services/ConversationManager.js","./ai/services/QuestionAnsweringService.js","./ai/services/QuestionGenerationService.js","./ai/services/SpeechInputAdapter.js","./ai/services/TextToSpeechService.js","./ai/utils/model-cache.js","./ai/utils/question-validator.js","./ai/workers/qa-qg.worker.js","./analyse.js","./app.js","./audio.js","./brand.svg","./checkin.js","./coach.js","./dsp.js","./features.js","./icon-192.png","./icon-512.png","./icon-safe.png","./images/check-in.webp","./images/practice-rooms.webp","./images/progress.webp","./images/speech-check.webp","./images/studio.webp","./index.html","./inference.js","./jakarta.woff2","./kernel.wasm","./manifest.webmanifest","./network.js","./panel.js","./personal.f16","./photos.js","./questions.f16","./questions.js","./report.js","./rooms.js","./rooms/classroom.glb.bin","./rooms/interview.glb.bin","./rooms/one-to-one.glb.bin","./rooms/online.glb.bin","./rooms/public-speaking.glb.bin","./rooms/workplace.glb.bin","./software.js","./speech.f16","./speech.json","./style.css","./symbols.js","./tap.js","./vendor/loaders/GLTFLoader.js","./vendor/three.core.min.js","./vendor/three.module.min.js","./vendor/utils/BufferGeometryUtils.js","./weights.js","./world.js"]
const urlOf=p=>new URL(p,self.registration.scope).href
const known=new Set(assets.map(urlOf))
self.addEventListener('install',event=>event.waitUntil((async()=>{
 
 const c=await caches.open(cacheName)
 await c.addAll(main.map(urlOf))
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const keys=await caches.keys()
 await Promise.all(keys.filter(k=>k.startsWith('conspee-')&&k!==cacheName).map(k=>caches.delete(k)))
 await self.clients.claim()
})()))
async function load(url,strict=false){
 const c=await caches.open(cacheName)
 const hit=await c.match(url)
 if(hit)return hit
 const res=await fetch(url)
 if(res.ok&&!res.redirected){
   try{await c.put(url,res.clone())}catch(err){if(strict)throw err}
 }else if(strict)throw Error('Not saved')
 return res
}
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET')return
 let url=event.request.url
 if(event.request.mode==='navigate'&&new URL(url).pathname===new URL(self.registration.scope).pathname)url=urlOf('./index.html')
 if(known.has(url))event.respondWith(load(url))
})
self.addEventListener('message',event=>{
 if(event.data!=='save-all')return
 const port=event.ports[0]
 event.waitUntil((async()=>{
   try{
     let n=0
     for(let i=0;i<assets.length;i+=3)await Promise.all(assets.slice(i,i+3).map(async p=>{
       await load(urlOf(p),true)
       port.postMessage({n:++n,total:assets.length})
     }))
     port.postMessage({done:true})
   }catch{port.postMessage({error:true})}
 })())
})
