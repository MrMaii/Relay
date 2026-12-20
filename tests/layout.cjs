// Real hit testing with local fixtures. Run from any folder with Playwright on NODE_PATH.
const {chromium}=require('playwright')
const {start}=require('./preview.cjs')
const assert=require('node:assert/strict')
async function run(){
  const {data,server,url,calls}=await start()
  let browser
  const issues=[]
  try{
    data.accounts[0].label='工作室与跨地区协作账号 · 第一组 · 非常长的账号名称'
    data.accounts[1].label='工作室与跨地区协作账号 · 第二组 · 非常长的账号名称'
    data.accounts[0].running=true
    data.accounts[0].folder='D:/demo/'+('revision-folder-'.repeat(10))
    data.accounts.push(...Array.from({length:12},(_,i)=>({...data.accounts[i%4],id:'extra'+i,main:false,hidden:i%3===0,label:'其他账号 '+i})))
    data.events=[{title:'同步项目',info:data.accounts[0].folder+'失败',time:data.stamp}]
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']})
    const p=await browser.newPage({viewport:{width:1440,height:900},locale:'zh-CN',reducedMotion:'reduce'})
    p.on('pageerror',e=>issues.push(e.message))
    p.setDefaultTimeout(7000)
    const settle=()=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok())))))
    const click=async (name,id='',parent='')=>{
      await p.locator(parent+' [data-action="'+name+'"]'+(id?'[data-id="'+id+'"]':'')).first().click()
      await settle()
    }
    const nav=n=>click('nav',n,'#nav')
    await p.goto(url)
    await p.waitForSelector('body:not(.starting) .channel')
    await p.evaluate(()=>document.fonts.ready)
    for(const [width,height] of [[1440,900],[1280,720],[1024,640],[880,680],[800,600],[780,630],[420,800],[360,740]]){
      await p.setViewportSize({width,height})
      await settle()
      const check=async (selector,label)=>{
        const results=await p.evaluate(selector=>{
          const errors=[]
          for(const el of document.querySelectorAll(selector)){
            const id=(el.dataset.action||el.id)+' '+(el.dataset.id||'')
            const {left,right,top,bottom}=el.getBoundingClientRect()
            if(!el.getClientRects().length){errors.push(id+' hidden');continue}
            const x=(left+right)/2,y=(top+bottom)/2
            if(!el.contains(document.elementFromPoint(x,y)))errors.push(id+' occluded')
            if(left<-1||right>innerWidth+1||top<-1||bottom>innerHeight+1)errors.push(id+' outside')
            const main=el.closest('#main')?.getBoundingClientRect()
            if(main&&(top<main.top-1||bottom>main.bottom+1))errors.push(id+' clipped by main')
          }
          return errors
        },selector)
        if(results.length)issues.push([width,height,label,results])
      }
      await nav('home')
      await check('#nav button,header .tools button,.footActions button,.autoPair button','shell')
      await check('.active-actions button,.rail [data-action=unify],.rail-head button','home')
      await nav('accounts')
      await check('.section-title button,.filters button,.profile:first-child button','accounts')
      await nav('sync')
      await click('syncMode','unified')
      await check('.syncBody .activate,.memberBar button,.memberSide .member:first-child,.section-title button','unified')
      await click('syncMode','object')
      await check('.syncBody .activate,.route select,.route button,.syncBody .warnBox button,.section-title button','object')
    }
    assert.ok(calls.every(r=>r.op==='state'))
    assert.equal(issues.length,0,JSON.stringify(issues))
    console.log('PASS · 8 window sizes · projected controls visible and clickable · read-only')
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
