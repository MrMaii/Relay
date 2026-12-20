const {start}=require('./preview.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function run(){
  const {server,url,data,calls}=await start()
  let browser
  try{
    data.accounts[1].running=false
    data.accounts.push({...data.accounts[1],id:'new',label:'设计师'})
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({locale:'zh-CN',viewport:{width:1040,height:650},reducedMotion:'reduce'})
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(5200)
    await p.route('**/api',route=>{
      const r=route.request().postDataJSON()
      if(r.op!=='projectPreview')return route.continue()
      const accounts=[{id:'studio',label:'原账号',desktop:true},{id:'lab',label:'本地开发',desktop:false},
        {id:'new',label:'设计师',desktop:true}]
      const details={create:0,threads:0,copy:0,attach:0,issues:[],roots:['demo/p']}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
        token:'preview',accounts:r.target?accounts.slice(0,2):accounts,warnings:[],previewOnly:false,
        projects:[{...details,name:'项目 A',id:'a',targets:['lab'],threads:3,copy:3,create:1},
          ...r.target?[]:[{...details,name:'空项目',id:'b',targets:['new'],publish:1}]]
      })})
    })
    const click=(op,id)=>p.locator('[data-action="'+op+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
    const body=p.locator('dialog[open] .dlgbody')
    const close=async()=>{await p.keyboard.press('Escape');await body.waitFor({state:'hidden'})}
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .channel')
    await click('cxProjectRoute')
    await p.locator('#unionList').waitFor()
    assert.match(await body.innerText(),/桌面端尚未初始化/)
    await click('unionReview')
    assert.match(await body.innerText(),/无法核验桌面侧栏/)
    assert.equal(await body.locator('#expandProjects').count(),0)
    await close()
    await click('unify')
    await click('toggleMembers')
    await click('memberPlan')
    await p.locator('#unionList').waitFor()
    assert.ok(await body.locator('input[value="b"]').isChecked())
    assert.match(await body.innerText(),/补登侧栏/)
    await body.locator('input[value="a"]').uncheck()
    await click('unionReview')
    const message=await body.innerText()
    assert.match(message,/设计师/)
    assert.match(message,/补登侧栏/)
    assert.doesNotMatch(message,/原账号|本地开发|无法核验/)
    assert.ok(await body.locator('#expandProjects').isChecked())
    await close()
    assert.ok(calls.every(x=>x.op==='preview'))
    assert.deepEqual(errors,[])
    console.log('PASS · exact recipients, CLI-only warning, desktop-only checkbox, empty sidebar repair')
  }finally{await browser?.close();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
