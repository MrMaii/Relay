// Drive the real controls at exact render boundaries. The test server only
// adds a sampling hook to the in-memory module; the shipped UI has no hooks.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {start}=require('./preview.cjs')

async function run(){
  const {url,server,data}=await start()
  const faults=[]
  let browser
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1280,height:760},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(9500)
    p.on('pageerror',e=>faults.push(e.message))
    p.on('console',m=>{if(m.type()==='error'||/vector view|INVALID_OPERATION/.test(m.text()))faults.push(m.text().slice(0,200))})
    await p.route('**/motion.js',async route=>{
      const response=await route.fetch()
      const source=await response.text()
      const extra=`
        globalThis.inspectFrame=t=>{
          let result
          const actual=space.draw
          space.draw=(pose,a,b)=>{
            result=structuredClone({pose,a,b})
            return []
          }
          try{draw(t)}finally{space.draw=actual}
          return result
        }
      `
      return route.fulfill({response,body:source+extra})
    })
    await p.goto(url)
    await p.waitForSelector('body:not(.starting,.priming,.flat) .channel')
    assert.ok(data.accounts.filter(a=>!a.hidden).length>=3)
    await p.emulateMedia({reducedMotion:'no-preference'})
    const {problems,measure}=await p.evaluate(async()=>{
      let now=performance.now()+500
      const issues=[],measure={}
      const tick=ms=>globalThis.inspectFrame(now+=ms)
      const step=ms=>{for(;ms>16;ms-=16)tick(16);return tick(ms)}
      const click=async el=>{if(!el)throw Error('Missing fixture button');el.click();await Promise.resolve()}
      const act=(a,id)=>click(document.querySelector('[data-action="'+a+'"]'+(id?'[data-id="'+id+'"]':'')))
      const channels=()=>[...document.querySelectorAll('.channel')]
      const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
      const jump=(a,b)=>Math.max(...['turn','tilt','bank','unit'].map(k=>Math.abs(a.pose[k]-b.pose[k])))
      const limit=(name,value,max)=>{
        measure[name]=Number(value.toFixed(2))
        if(!(value<=max))issues.push(name+' '+measure[name]+' > '+max)
      }
      Object.defineProperty(performance,'now',{value:()=>now,configurable:true})
      try{
        tick(0)
        await click(channels()[0]);step(720)
        await click(channels()[1])
        let before=step(157)
        await click(channels()[2])
        let after=tick(1)
        limit('retarget before edge',jump(before,after),2.5)
        if(before.a.number!==after.a.number)issues.push('Changed the visible provider on a face-on surface')
        step(720)
        await click(channels()[1])
        before=step(312)
        await click(channels()[0])
        after=tick(1)
        limit('retarget after edge',jump(before,after),2.5)
        const reset=step(720)
        if(reset.a.number!=='01')issues.push('Rapid choice did not land on the last account')
        const hit=document.querySelector('#handle')
        hit.setPointerCapture=()=>{}
        const event=(type,x,y,id=1)=>hit.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,pointerId:id,clientX:x,clientY:y}))
        event('pointerdown',585,390)
        event('pointermove',786,254)
        step(260)
        event('pointerup',786,254)
        before=tick(16)
        if(Math.abs(before.pose.turn-reset.pose.turn)<30)issues.push('Drag ignored')
        await act('reset')
        after=tick(1)
        limit('reset',jump(before,after),3)
        limit('resting pose',jump(reset,step(850)),.2)
        const wheel=()=>hit.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}))
        wheel();wheel();wheel()
        after=tick(1)
        limit('first zoom frame',Math.abs(after.pose.unit-reset.pose.unit),1.8)
        before=step(480)
        if(before.pose.unit<reset.pose.unit*1.13)issues.push('Zoom ignored')
        await act('expand')
        after=tick(1)
        limit('zoom to layers',jump(before,after),2.5)
        before=step(157)
        await act('expand')
        after=tick(1)
        limit('collapse early',jump(before,after),2.5)
        step(890)
        event('pointerdown',580,389)
        event('pointermove',715,330,2)
        after=step(194)
        limit('unrelated pointer',jump(reset,after),.8)
        event('pointercancel',715,330)
        await act('nav','sync')
        if(!document.querySelector('#fromId'))await act('syncMode','object')
        step(760)
        await act('swap')
        before=step(210)
        await act('swap')
        after=tick(1)
        limit('reverse route primary',distance(before.pose.duo,after.pose.box),5)
        limit('reverse route secondary',distance(before.pose.box,after.pose.duo),5)
        limit('reverse route angle',Math.max(...['turn','bank','slide'].map(k=>Math.abs(before.pose[k]+after.pose[k]))),2.5)
        limit('reverse route size',Math.abs(before.pose.unit-after.pose.unit),1.2)
        const end=step(720)
        if(end.pose.box.x>=end.pose.duo.x)issues.push('Swap settled on wrong side')
      }finally{delete performance.now}
      return {problems:issues,measure}
    })
    console.log('Sampled max changes',JSON.stringify(measure))
    assert.deepEqual([...faults,...problems],[])
    console.log('PASS · rapid retargeting · tilt reset · interrupted zoom · reversed layers · pointer isolation · double swap')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
