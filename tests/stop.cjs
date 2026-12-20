// Exercise the actual cancel/reopen controls with a slow two-group fixture.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')

async function run(){
  const {data,server,url}=await start()
  data.accounts.find(a=>a.id==='lab').running=false
  let browser,release
  const hold=new Promise(ok=>{release=ok})
  const events=[],faults=[]
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const view=await browser.newPage({viewport:{width:1050,height:700},locale:'zh-CN',reducedMotion:'reduce'})
    view.setDefaultTimeout(6500)
    view.on('pageerror',e=>faults.push(e.message))
    const btn=x=>view.locator('[data-action="'+x+'"]').first()
    const send=(route,json)=>route.fulfill({json})
    let token
    await view.route('**/api',async route=>{
      const r=route.request().postDataJSON()
      if(!['projectBegin','projectStep','projectStop'].includes(r.op))return route.continue()
      events.push([r.op,r.remaining])
      if(r.op==='projectBegin'){
        token=r.token
        return send(route,{total:2})
      }
      if(!token||token!==r.token)faults.push('Wrong batch')
      if(r.op==='projectStep'){
        await hold
        return send(route,{done:7,extras:1,errors:[],reports:[]})
      }
      return send(route,{errors:[],reports:[{name:'原型',account:'开发组',ok:true,verified:7,expected:7,desktop:true}]})
    })
    await view.goto(url)
    await view.waitForSelector('body:not(.starting) .channel')
    await btn('cxProjectRoute').click()
    await btn('unionReview').click()
    const pending=view.waitForRequest(r=>r.url()===url+'/api'&&r.postDataJSON()?.op==='projectStep')
    await btn('unionRun').click()
    await pending
    await btn('stopSync').click()
    assert.ok(await btn('stopSync').isDisabled())
    await btn('minimizeTask').click()
    await btn('activity').click()
    assert.ok(await btn('stopSync').isDisabled())
    release()
    await view.waitForFunction(()=>document.querySelector('#dialog[open] h2')?.textContent.includes('已停止'))
    const result=await view.locator('#dialog[open] .dlgbody').innerText()
    assert.match(result,/已处理 1 \/ 2 组，剩余 1 组未启动/)
    assert.match(result,/1\/1 个项目通过，7\/7 条会话/)
    assert.doesNotMatch(result,/未完成|未能核验|7\/13/)
    assert.deepEqual(events,[['projectBegin',undefined],['projectStep',2],['projectStop',1]])
    assert.deepEqual(faults,[])
    console.log('PASS · stop once · minimize · reopen · remaining groups skipped · partial verification')
  }finally{
    release()
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
