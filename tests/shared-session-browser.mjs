// ONE SIGN-IN FOR BOTH SITES (Owen, 2026-12-11: "in on one is in on both, out on one is out on
// both"). Both sites are served at their REAL addresses, through Playwright routes, because the
// whole design rests on the browser's own rule that easter.company and launcher.easter.company are
// one site: a frame of the launcher inside easter.company then reads the launcher's own storage.
// A test on 127.0.0.1 ports would be two unrelated sites and would prove nothing about that.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';

const roots={'https://launcher.easter.company':resolve('site'),
 'https://easter.company':resolve(process.env.EASTER_CORPORATE_SITE||'/root/eastercompany.github.io/site')};
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.json':'application/json','.txt':'text/plain'};
const KEY='easter-company-web-session-v1';
const account={id:17,username:'fixture_player',displayName:'Fixture Player',passwordRequired:false,microsoftLinked:false,providers:[],roles:[],picture:null};
const signed={account,session:{token:'fixture-session',expiresAt:new Date(Date.now()+3600000).toISOString()}};
const IN='Account options',OUT='Sign in or create an Easter Company account';
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox']});
async function fresh(){
 const context=await browser.newContext({reducedMotion:'reduce'});
 for(const [origin,root] of Object.entries(roots))await context.route(origin+'/**',async route=>{
  let pathname=decodeURIComponent(new URL(route.request().url()).pathname);if(pathname.endsWith('/'))pathname+='index.html';
  const path=resolve(root,'.'+pathname);
  try{if(!path.startsWith(root+sep))throw Error('outside');await route.fulfill({status:200,headers:{'content-type':mime[extname(path)]||'application/octet-stream','access-control-allow-origin':'*'},body:await readFile(path)});}
  catch{await route.fulfill({status:404,body:''});}
 });
 await context.route('https://jyjshd22z3.execute-api.us-east-2.amazonaws.com/**',async route=>{
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS','access-control-allow-headers':'*'}});
  const path=new URL(route.request().url()).pathname;let body={};let status=200;
  if(path.endsWith('/password/login'))body=signed;
  else if(path.endsWith('/me'))body={account};
  else if(path.endsWith('/providers'))body={providers:['microsoft']};
  else if(path.endsWith('/settings'))body={settings:{},revision:1};
  else if(path.endsWith('/logout'))status=204;
  else {status=404;body={error:'fixture_unhandled'};}
  await route.fulfill({status,headers:{'access-control-allow-origin':'*'},contentType:'application/json',body:status===204?'':JSON.stringify(body)});
 });
 return context;
}
const open=async(context,origin)=>{const page=await context.newPage();await page.goto(origin+'/');return page;};
const shows=(page,name)=>page.getByRole('button',{name,exact:name===IN}).waitFor({timeout:15000});
async function signIn(page){
 await page.getByRole('button',{name:OUT}).click();
 await page.locator('#desktop-company-signin input[name=identifier]').fill('fixture_player');
 await page.locator('#desktop-company-signin input[name=password]').fill('fixture-passphrase');
 await page.locator('#desktop-company-signin button[type=submit]').click();
 await shows(page,IN);
}
async function signOut(page){await page.getByRole('button',{name:IN}).click();await page.getByRole('button',{name:'Sign out',exact:true}).click();await shows(page,OUT);}
const CORP='https://easter.company',LAUNCHER='https://launcher.easter.company';
try{
 for(const [first,second] of [[CORP,LAUNCHER],[LAUNCHER,CORP]]){
  const context=await fresh();
  const a=await open(context,first),b=await open(context,second);
  await shows(a,OUT);await shows(b,OUT);
  await signIn(a);
  await shows(b,IN);   // in on one is in on the other, in a tab already open
  const c=await open(context,second);await shows(c,IN);   // and on a fresh load
  await signOut(c);
  await shows(a,OUT);await shows(b,OUT);   // out on one is out on both
  const d=await open(context,first);await shows(d,OUT);
  console.log(`signed in on ${first}: ${second} followed, live and on load; signed out on ${second}: both followed`);
  await context.close();
 }
 // A session easter.company kept by itself before the two were shared moves into the shared copy.
 {
  const context=await fresh();
  const page=await context.newPage();await page.goto(CORP+'/robots.txt');
  await page.evaluate(([key,value])=>localStorage.setItem(key,value),[KEY,JSON.stringify({token:'fixture-session',expiresAt:Date.parse(signed.session.expiresAt),account})]);
  await page.goto(CORP+'/');await shows(page,IN);
  await page.waitForFunction(key=>localStorage.getItem(key)===null,KEY);
  const launcher=await open(context,LAUNCHER);await shows(launcher,IN);
  console.log('a session easter.company kept on its own moved into the shared copy, and no local copy is left');
  await context.close();
 }
 // The frame answers no page but easter.company.
 {
  const context=await fresh();
  await context.route('https://stranger.test/**',route=>route.fulfill({status:200,contentType:'text/html',body:'<!DOCTYPE html><body></body>'}));
  const launcher=await open(context,LAUNCHER);
  await launcher.evaluate(([key,value])=>localStorage.setItem(key,value),[KEY,JSON.stringify({token:'fixture-session',expiresAt:Date.parse(signed.session.expiresAt),account})]);
  const stranger=await context.newPage();await stranger.goto('https://stranger.test/');
  const heard=await stranger.evaluate(()=>new Promise(done=>{
   const got=[];addEventListener('message',event=>got.push(event.data));
   const frame=document.createElement('iframe');frame.src='https://launcher.easter.company/session-frame.html';
   frame.onload=()=>{frame.contentWindow.postMessage({type:'easter-session',op:'hello'},'*');frame.contentWindow.postMessage({type:'easter-session',op:'remove',id:1},'*');setTimeout(()=>done(got),1500);};
   document.body.append(frame);
  }));
  assert.deepEqual(heard,[],'another site hears nothing from the frame');
  assert.notEqual(await launcher.evaluate(key=>localStorage.getItem(key),KEY),null,'and cannot sign anyone out through it');
  console.log('the frame neither answers nor obeys any other site');
  await context.close();
 }
 console.log('PASS: one sign-in across easter.company and launcher.easter.company');
}finally{await browser.close();}
