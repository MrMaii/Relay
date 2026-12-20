// Render real dialogs with synthetic verification replies only.
const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,data}=await start()
  let browser
  try{
    data.accounts[1].running=false
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1140,height:720},locale:'zh-CN',reducedMotion:'reduce'})
    const faults=[]
    p.setDefaultTimeout(4400)
    p.on('pageerror',e=>faults.push(e.message))
    let step
    await p.route('**/api',route=>{
      const r=route.request().postDataJSON()
      if(r.op!=='projectStep')return route.continue()
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(step)})
    })
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .channel')
    const click=name=>p.locator('[data-action="'+name+'"]').first().click()
    const body=p.locator('#dialog[open] .dlgbody')
    const fresh={name:'设计部 · <构建> & 开发',account:'工作室',expected:5,verified:5,desktop:true,ok:true}
    async function show(reports,extra={}){
      step={done:5,extras:1,errors:[],reports,...extra}
      await click('cxProjectRoute')
      await click('unionReview')
      await click('unionRun')
      await p.waitForFunction(()=>document.querySelector('#dialog[open] h2')&&!document.querySelector('#jobText')&&!document.querySelector('[data-action=unionRun]'))
      return body.innerText()
    }
    async function close(){await p.keyboard.press('Escape');await body.waitFor({state:'hidden'})}
    const indexing=await show([{...fresh,desktop:false}])
    assert.doesNotMatch(indexing,/请在 Codex 侧栏|桌面归属已核验/)
    assert.match(indexing,/桌面归属未核验/)
    assert.match(indexing,/仅原生索引/)
    await close()
    const passed=await show([fresh])
    assert.match(passed,/桌面归属已核验/)
    assert.match(passed,/设计部 · <构建> & 开发/)
    assert.match(passed,/5\/5 条会话/)
    assert.match(passed,/最近/)
    await close()
    const partial=await show([{...fresh,ok:false,verified:2}])
    assert.match(partial,/归属未通过/)
    assert.match(partial,/2\/5/)
    assert.doesNotMatch(partial,/请在 Codex 侧栏|桌面归属已核验/)
    await close()
    const absent=await show([])
    assert.match(absent,/项目核验未完成/)
    assert.doesNotMatch(absent,/桌面归属已核验/)
    await close()
    await p.setViewportSize({width:390,height:700})
    const long='名称和目录很长的演示项目'.repeat(20)
    await show([{...fresh,name:long},{...fresh,name:'空项目',expected:0,verified:0,desktop:false},
      {...fresh,name:'局部失败',verified:1,ok:false,account:long}],{errors:['尚未归类']})
    const text=await body.innerText()
    assert.match(text,/局部失败/)
    assert.match(text,/空项目/)
    assert.match(text,/尚未归类/)
    assert.doesNotMatch(text,/0\/0 条/)
    assert.ok(await body.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Result scrolls sideways')
    assert.ok(await body.locator('details').count())
    await body.locator('details summary').last().click()
    assert.ok((await body.locator('details pre').last().innerText()).includes(long))
    assert.deepEqual(faults,[])
    console.log('PASS · desktop, index only, failed and missing verification, mixed results, small viewport')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
