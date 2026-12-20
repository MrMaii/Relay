// Hold one simulated response while the user moves between screens.
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
const assert=require('node:assert/strict')
async function run(){
  const {data,server,url,calls}=await start()
  const faults=[]
  let browser,release
  try{
    data.accounts.find(a=>a.id==='lab').running=false
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1140,height:720},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(4500)
    p.on('pageerror',e=>faults.push(e.message))
    const action=(op,id='',within='')=>p.locator(within+' [data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first()
    const click=(...args)=>action(...args).click()
    const esc=async()=>{await p.keyboard.press('Escape');await p.locator('dialog[open]').waitFor({state:'hidden'})}
    const body=p.locator('#dialog[open] .dlgbody')
    let onHold,delay,arrived
    const hold=op=>{
      onHold=op
      delay=new Promise(resolve=>{release=resolve})
      return new Promise(resolve=>{arrived=resolve})
    }
    await p.route('**/api',async route=>{
      const r=route.request().postDataJSON()
      if(r.op===onHold){arrived();await delay}
      await route.continue()
    })
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .channel')
    const step=hold('projectStep')
    await click('cxProjectRoute')
    await click('unionReview')
    await click('unionRun')
    await step
    await esc()
    const island=action('activity')
    assert.ok(await island.isVisible(),'Progress must stay reachable after closing the sync dialog')
    await island.click()
    await action('stopSync').waitFor()
    await esc()
    await click('settings')
    release()
    await p.waitForFunction(()=>document.querySelector('#activity')?.dataset.state==='done')
    assert.match(await body.innerText(),/操作记录/,'Background completion must leave the current dialog intact')
    await esc()
    await island.click()
    assert.match(await body.innerText(),/2\/2 个项目通过，5\/5 条会话/)
    await esc()
    assert.ok(!await island.isVisible())
    const close=hold('closeWindow')
    data.accounts[1].running=true
    await click('refresh')
    await click('nav','accounts','#nav')
    await click('closeWindow','lab')
    await click('confirmWindow')
    await close
    await esc()
    await island.click()
    assert.match(await body.innerText(),/开发组/)
    release()
    await p.waitForFunction(()=>document.querySelector('#dialog[open] h2')?.textContent.includes('窗口操作结果'))
    await esc()
    assert.equal(calls.filter(x=>x.op==='closeWindow').length,1)
    assert.deepEqual(faults,[])
    console.log('PASS · background progress · reopen · results while settings open · window tasks')
  }finally{
    release?.()
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
