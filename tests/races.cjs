// Responses are deliberately delivered out of order. No request leaves this process.
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
const assert=require('node:assert/strict')
async function run(){
  const {data,server,url,calls}=await start()
  const faults=[],issues=[],gates=new Map()
  let browser
  const check=(ok,text)=>{if(!ok)issues.push(text)}
  try{
    data.accounts[1].running=false
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1180,height:740},locale:'zh-CN',reducedMotion:'reduce'})
    p.setDefaultTimeout(5500)
    p.on('pageerror',e=>faults.push(e.message))
    const action=(op,id='',within='')=>p.locator(within+' [data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first()
    const click=(...args)=>action(...args).click()
    const nav=n=>click('nav',n,'#nav')
    const esc=async()=>{await p.keyboard.press('Escape');await p.locator('dialog[open]').waitFor({state:'hidden'})}
    const body=p.locator('#dialog[open] .dlgbody')
    function hold(op){
      let arrive,release
      const start=new Promise(r=>arrive=r),wait=new Promise(r=>release=r)
      gates.set(op,{arrive,release,wait})
      return {release,start}
    }
    await p.route('**/api',async route=>{
      const q=route.request().postDataJSON()
      const op=q.op==='state'&&q.force?'refresh':q.op
      const gate=gates.get(op)
      if(!gate)return route.continue()
      gate.arrive()
      const fail=await gate.wait
      gates.delete(op)
      if(fail)return route.fulfill({status:400,json:{error:fail}})
      await route.continue()
    })
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .channel')
    // A retired read must not close a newer dialog if it fails.
    const note=hold('note')
    await click('search')
    await p.locator('#quick').fill('玻璃')
    await click('note')
    await note.start
    check(!await action('copyNote').isVisible()||await action('copyNote').isDisabled(),'Copy is clickable before the note exists')
    await esc()
    const preview=hold('projectPreview')
    await click('cxProjectRoute')
    await preview.start
    note.release('前一份文件找不到了')
    await p.waitForTimeout(140)
    check(await body.isVisible()&&await body.locator('.spinner').isVisible(),'Stale error closed the newer preview')
    preview.release()
    await p.waitForTimeout(250)
    if(await body.isVisible())await esc()
    // A settings update should not steal focus back from the new dialog.
    const auto=hold('auto')
    await click('settings')
    await click('auto','','dialog')
    await auto.start
    await esc()
    await click('search')
    await p.locator('#quick').fill('Prism')
    auto.release()
    await p.waitForTimeout(190)
    check(await p.locator('#quick').isVisible()&&await p.locator('#quick').inputValue()==='Prism','Settings overwrote a later search')
    await esc()
    // Preserve query, caret and actual focus if a refresh finishes mid-typing.
    await nav('accounts')
    const refresh=hold('refresh')
    await click('refresh')
    await refresh.start
    await p.locator('#query').fill('设计工作室')
    await p.locator('#query').evaluate(el=>el.setSelectionRange(1,3))
    refresh.release()
    await p.waitForTimeout(250)
    check(await p.locator('#query').evaluate(el=>el===document.activeElement&&el.selectionStart===1&&el.selectionEnd===3),'An index refresh discarded the caret')
    // A failed edit keeps the draft. A belated successful edit must not change the active page.
    await click('add')
    await p.locator('#label').fill('回归账号')
    const failed=hold('edit')
    await p.locator('[form=edit]').click()
    await failed.start
    failed.release('模拟重名')
    await p.waitForTimeout(180)
    check(await p.locator('#label').inputValue()==='回归账号','Failed edit lost the draft')
    const save=hold('edit')
    await p.locator('[form=edit]').click()
    await save.start
    await esc()
    await nav('sessions')
    await click('settings')
    save.release()
    await p.waitForTimeout(290)
    check(await body.isVisible()&&await p.locator('body[data-page=sessions]').count(),'Late edit interrupted the current screen')
    if(await body.isVisible())await esc()
    assert.equal(calls.filter(r=>r.op==='edit').length,1)
    assert.deepEqual(issues.concat(faults),[])
    console.log('PASS · stale reads · detached writes · loading controls · edit retry · caret')
  }finally{
    for(const g of gates.values())g.release()
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
