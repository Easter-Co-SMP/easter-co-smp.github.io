// ONE SIGN-IN FOR easter.company AND launcher.easter.company. Owen, 2026-12-11: "once I have signed in
// to either website, since the domain is shared the login session should also be shared, in on one
// is in on both, out on one is out on both".
//
// The session lives in THIS origin's storage, under the key site/web-account.mjs already uses, so
// the launcher's own pages read it directly. easter.company embeds this page invisibly and reads
// and writes the same entry through it (web-account.mjs, frameStorage). Browsers do not partition
// this frame's storage there, because both addresses are one site (easter.company).
//
// Why a frame rather than a cookie on .easter.company: a cookie would travel with every request to
// every easter.company host, GitHub's servers among them, and the accounts service takes no
// cookies on purpose (e-cloud api/cors.py). Here the token never leaves this origin's storage
// except to a page on the list below, and only by postMessage addressed to that origin.
(function(){
'use strict';
var KEY='easter-company-web-session-v1';
var PARENTS=['https://easter.company'];
if(window.parent===window)return;
var parentOrigin=null;
function send(message){
 if(!parentOrigin)return;
 message.type='easter-session';
 window.parent.postMessage(message,parentOrigin);
}
function read(){try{return localStorage.getItem(KEY);}catch(error){return null;}}
window.addEventListener('message',function(event){
 if(event.source!==window.parent||PARENTS.indexOf(event.origin)===-1)return;
 var message=event.data;
 if(!message||message.type!=='easter-session')return;
 parentOrigin=event.origin;
 try{
  if(message.op==='set'&&typeof message.value==='string')localStorage.setItem(KEY,message.value);
  else if(message.op==='remove')localStorage.removeItem(KEY);
 }catch(error){/* A storage that refuses keeps the parent's copy in memory only. */}
 if(message.op==='hello')send({op:'value',value:read()});
 else if(message.op==='set'||message.op==='remove')send({op:'saved',id:message.id});
});
// Another tab on either site changed the session: tell the page that embeds this one.
window.addEventListener('storage',function(event){
 if(event.key!==KEY&&event.key!==null)return;
 send({op:'changed',value:read()});
});
})();
