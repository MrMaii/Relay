// The animated cover owns all input until the first home frame.
const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,calls}=await start()
  let browser
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1280,height:800},locale:'zh-CN',reducedMotion:'no-preference'})
    p.setDefaultTimeout(17000)
    const errors=[]
    const cleanCut=async()=>{
      assert.equal(await p.locator('body.printing,.develop').count(),0)
      assert.ok(await p.evaluate(()=>[...document.querySelectorAll('.active,.rail,#nav,.tools,.brand,.module-tools,.footActions,.auto-status')].every(n=>getComputedStyle(n).clipPath==='none')))
    }
    p.on('pageerror',e=>errors.push(e.message))
    const shot=n=>p.locator('body.starting #intro.ready[data-shot="'+n+'"]').waitFor()
    const home=async()=>{
      await p.locator('body:not(.starting) .mergeEntry').waitFor()
      assert.equal(await p.locator('header[inert],main[inert],footer[inert]').count(),0)
      assert.equal(await p.locator('body.flat').count(),0)
      await p.locator('.brand').focus()
      assert.ok(await p.locator('.brand').evaluate(el=>el===document.activeElement))
    }
    const check=async()=>{
      assert.ok(await p.evaluate(()=>{
        const before=document.activeElement
        document.querySelector('main .activate').focus()
        return document.activeElement===before
      }),'A button behind the opening can receive focus')
      for(const key of ['Tab','Tab','Shift+Tab']){
        await p.keyboard.press(key)
        assert.ok(await p.evaluate(()=>!document.activeElement.closest('header,main,footer')))
      }
    }
    await p.goto(url)
    await shot(0)
    await check()
    await p.keyboard.press('Enter')
    await home()
    await p.locator('.brand').click()
    await shot(1)
    await check()
    await p.keyboard.press('Control+k')
    await p.locator('dialog[open] #quick').waitFor()
    await p.keyboard.press('Escape')
    await home()
    await p.locator('.brand').click()
    await shot(1)
    await p.emulateMedia({reducedMotion:'reduce'})
    await home()
    await cleanCut()
    // A key arriving during the overlap must cancel both ink layers. Use
    // a DOM observer so this stays reliable even on a slow graphics device.
    await p.emulateMedia({reducedMotion:'no-preference'})
    await p.evaluate(()=>{
      const ob=new MutationObserver(()=>{
        if(!document.body.classList.contains('printing'))return
        ob.disconnect()
        window.overlap={masks:document.querySelectorAll('.develop').length,
          inert:document.querySelectorAll('header[inert],main[inert],footer[inert]').length}
        const event=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})
        document.dispatchEvent(event)
        window.overlap.taken=event.defaultPrevented
      })
      ob.observe(document.body,{attributes:true,attributeFilter:['class']})
    })
    await p.locator('.brand').click()
    await p.waitForFunction(()=>!!window.overlap)
    assert.deepEqual(await p.evaluate(()=>window.overlap),{masks:8,inert:3,taken:true})
    await home()
    await cleanCut()
    await p.locator('#nav [data-id=accounts]').click()
    await p.locator('#nav [aria-current=page][data-id=accounts]').waitFor()
    await p.locator('#nav [data-id=home]').click()
    await home()
    assert.deepEqual(calls,[])
    assert.deepEqual(errors,[])
    console.log('PASS · inert home · Tab · Enter skip · replay · Ctrl+K search · reduced motion · cut interruption · navigation · no launches')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
