// Interaction and failure paths, never connected to a real Relay service.
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
const assert=require('node:assert/strict')
async function run(){
  const {data,server,url,calls}=await start()
  const faults=[]
  let browser
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1120,height:710},locale:'zh-CN',reducedMotion:'reduce'})
    p.on('pageerror',e=>faults.push(e.message))
    p.setDefaultTimeout(7000)
    const action=(op,id,parent='')=>p.locator(parent+' [data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first()
    const click=(...args)=>action(...args).click()
    const nav=n=>click('nav',n,'#nav')
    const requests=op=>calls.filter(r=>r.op===op)
    const dismiss=async()=>{
      await p.keyboard.press('Escape')
      await p.locator('dialog[open]').waitFor({state:'hidden'})
    }
    const opened=()=>p.waitForSelector('dialog[open] .dlgbody:not(:has(.spinner))')
    const startPage=async()=>{
      await p.goto(url)
      await p.waitForSelector('body:not(.starting) .channel')
    }
    await startPage()
    await nav('accounts')
    await click('pick','studio')
    await click('syncUndo','studio')
    await p.waitForSelector('#toast.show')
    const preview=requests('codexPreview').at(-1)
    assert.equal(preview.target,'studio','An account-level undo must address that account, never its peer')
    assert.equal(requests('codexUndo').length,0)
    await nav('accounts')
    await click('pick','lab')
    await click('syncPreview','lab')
    await opened()
    assert.equal(requests('codexPreview').at(-1).source,'lab')
    await dismiss()
    assert.deepEqual(faults,[])
    console.log('PASS · account, route and selection workflows')
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
