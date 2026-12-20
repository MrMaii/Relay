const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {data,server,url,calls}=await start()
  let browser
  const issues=[]
  try{
    data.accounts[3].hidden=true
    data.accounts[2].running=true
    data.accounts[2].label='一组标识 · Claude'
    data.accounts[0].label='一组标识 · Codex'
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1100,height:720},locale:'zh-CN',reducedMotion:'reduce'})
    p.on('pageerror',e=>issues.push(e.message))
    p.setDefaultTimeout(5000)
    const action=(op,id='',within='')=>p.locator(within+' [data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first()
    const click=(...args)=>action(...args).click()
    const check=(ok,label)=>{if(!ok)issues.push(label)}
    const esc=()=>p.keyboard.press('Escape')
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .mergeEntry')
    await click('nav','accounts','#nav')
    await click('filter','hidden')
    check(!await action('batchClose').isVisible()||!await action('batchClose').isEnabled(),'Hidden list offered closing unrelated visible accounts')
    check(!await p.locator('.section-title [data-action=launch]').isVisible(),'Hidden list offered opening unrelated visible accounts')
    await click('filter','all')
    await p.locator('#query').fill('一组标识')
    await click('batchClose')
    assert.deepEqual(await p.locator('.closeChoice').evaluateAll(els=>els.map(e=>e.value)),['draft'])
    check(await action('confirmWindow').isDisabled(),'Batch exit enabled with no accounts selected')
    await p.locator('.closeChoice').check()
    check(await action('confirmWindow').isEnabled(),'Batch exit unavailable after selection')
    await esc()
    await p.locator('.section-title .actions button').first().click()
    await p.waitForTimeout(400)
    const request=calls.find(r=>r.op==='launch')
    check(request?.ids?.slice().sort().join(',')==='draft,studio','Opening filtered accounts also targeted other users')
    check(calls.filter(r=>r.op==='launch').length===1,'Expected a single batch request')
    check(!data.accounts[3].running,'A hidden account was launched')
    await p.locator('#query').fill('不存在的名字')
    check(await p.locator('.section-title .actions button').first().isDisabled(),'Empty filters can launch accounts')
    check(!calls.some(r=>r.op==='closeWindow'),'A dismissed batch dialog changed windows')
    assert.deepEqual(issues,[])
    console.log('PASS · filtered account scope · hidden accounts · explicit close selection · empty filters')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})