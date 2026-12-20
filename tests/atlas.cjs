const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')

async function run(){
  const {url,server}=await start()
  const faults=[]
  let browser
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:960,height:670},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(8500)
    p.on('pageerror',e=>faults.push(e.message))
    p.on('console',m=>{if(m.type()==='error'||/vector view|INVALID_OPERATION/.test(m.text()))faults.push(m.text().slice(0,320))})
    const ready=()=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
    const button=name=>p.locator('[data-action="'+name+'"]').first()
    const view=async(width,height)=>{
      await p.setViewportSize({width,height})
      await ready()
    }
    await p.goto(url)
    await p.waitForSelector('body:not(.starting,.priming) .channel')
    await p.locator('#nav [data-id=memory]').click()
    const items=p.locator('.specimen')
    await items.nth(4).waitFor()
    const sizes=[[360,640],[390,780],[420,800],[540,676],[590,700],[649,674],[650,620],[780,630],[799,710],[800,640],[910,590],[1280,720]]
    for(const [w,h] of sizes){
      await view(w,h)
      const all=await items.evaluateAll(items=>items.map(e=>{
        const box=x=>e.querySelector(x).getBoundingClientRect()
        const r=box('.specLabel'),text=box('b'),qty=box('strong'),model=box('.artifactSlot')
        const main=document.querySelector('#main').getBoundingClientRect()
        const overflow=text.top<qty.bottom&&qty.top<text.bottom&&text.left<qty.right-1&&qty.left<text.right-1
        const first=document.elementFromPoint(model.x+model.width/2,model.y+model.height/2)
        return {id:e.dataset.id,visible:r.bottom<main.bottom+3&&r.top>main.top&&e.contains(first),
          size:Math.round(Math.min(model.height,model.width)),overflow}
      }))
      const bad=all.filter(r=>!r.visible||r.size<58||r.overflow)
      if(bad.length)faults.push([w,h,bad])
    }
    for(const w of [360,620,780,1190]){
      await view(w,690)
      await items.first().focus()
      await p.keyboard.press('ArrowDown')
      const i=await items.evaluateAll(group=>group.indexOf(document.activeElement))
      if(i!==(w<650?3:1))faults.push([w,'ArrowDown',i])
      if(w<650){
        await items.nth(2).focus()
        await p.keyboard.press('ArrowDown')
        assert.equal(await items.evaluateAll(xs=>xs.indexOf(document.activeElement)),4)
        await p.keyboard.press('ArrowUp')
        assert.equal(await items.evaluateAll(xs=>xs.indexOf(document.activeElement)),2)
      }
    }
    await view(780,630)
    await items.first().click()
    await p.locator('.dirRow').first().waitFor()
    for(const [w,h] of sizes.slice(0,10)){
      await view(w,h)
      const first=await p.locator('.dirRow').first().boundingBox()
      const last=await p.locator('#main').boundingBox()
      if(first.y+first.height>last.y+last.height+2)faults.push([w,'First directory hidden'])
    }
    await button('allDocs').click()
    await p.locator('.docRow').first().waitFor()
    for(const [w,h] of sizes.slice(0,10)){
      await view(w,h)
      const first=await p.locator('.docRow').first().boundingBox()
      const last=await p.locator('#main').boundingBox()
      if(first.y+first.height>last.y+last.height+2)faults.push([w,'First document hidden'])
    }
    await view(390,720)
    const original=await p.locator('.shelf').getAttribute('data-id')
    if(await button('docNext').isVisible()){
      await button('docNext').click()
      assert.notEqual(await p.locator('.shelf').getAttribute('data-id'),original)
      await button('docPrev').click()
      assert.equal(await p.locator('.shelf').getAttribute('data-id'),original)
    }
    await button('openCurrent').last().click()
    await p.locator('#dialog[open]').waitFor()
    if(faults.length)throw Error(JSON.stringify(faults))
    console.log('PASS · first-viewport categories · keyboard rows · directories and files · 12 sizes')
  }finally{
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
