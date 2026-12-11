// THE ACCOUNT PAGE. site/account/ is the address Microsoft sends the browser back to, so this
// module has three jobs and one rule.
//
//   start     the player presses Microsoft - here, or in the chooser on any page, which starts
//             the flow itself and sends the browser straight here with the answer. The page asks
//             the service to begin a flow and navigates to the authorize URL the service answers
//             with. ?provider=microsoft is still answered for, because it is an address a person
//             can still arrive at; nothing on the site sends the browser through it any more.
//   callback  Microsoft returns with either ?code=&state= or ?error=&error_description=. The
//             code case posts those two values, the state exactly as received, to the exchange;
//             the error case is a refusal and is never exchanged.
//   success   and then the page is done with the player: a signed-in answer is not painted here at
//             all. Every way a sign-in can succeed - this callback, a provider, the direct Company
//             username/password form, or a stored session re-validated on boot - funnels through
//             signedIn() below, and signedIn() sends the browser to the site root, or to the return
//             target this tab asked for when another household app sent it here to sign in
//             (site/auth-return.mjs, `?app=`/`?next=`). Owen, 2026-10-26, looking at this page signed
//             in: it should "redirect back to the / page once signed in. Do not show whatever this
//             is." Signing out is not lost with the panel it used to draw: every page carries it in
//             the nav's account menu (site/web.js, `action('Sign out', ...)`), which is the surface a
//             signed-in visitor actually has.
//
// The rule: this page holds no Microsoft token and never asks for a Minecraft session. The
// backend discards the refresh token by design (doc/BROWSER_SIGN_IN.md, section 4), so Play
// stays in the launcher; a browser session can identify the player, read the store and place
// orders.
//
// Every failure is drawn in one alert region, and wherever the account service spoke, the
// sentence is the service's own - the `message` from its own body - rather than this page's
// invention. That includes the 503 redirect_uri_not_registered case, which is the service
// saying what a human still has to register rather than a sign-in that broke.
import {webAccount} from '../web-account.mjs';
import {REDIRECT_URI,ACCOUNT_PATH,NOT_CONFIGURED,readCallback} from './microsoft-signin.mjs';
// WHERE A SUCCESS LEAVES, when another app sent the browser here to sign in. One module owns the
// allow-list, the storage and the consume-once rule (site/auth-return.mjs, and doc/auth-return.md is
// the contract this page and e-server both build against); this page only asks it.
import {rememberReturnTarget,takeTarget,forgetTarget} from '../auth-return.mjs';

// The sign-in options are not written out here either. This page and the nav's dialog draw the
// same panel from site/signin-options.mjs - the Microsoft button, the provider buttons in one
// order, the note that says what a provider is for, and the direct Company username/password
// form - because Owen signed in for real on 2026-10-26 and found the page "does not show the same
// content as the sign-in modal, but it should (missing direct sign in options)". Two surfaces that
// look the same today is exactly what drifts, so there is one renderer and one copy table.
import {SIGN_IN_TITLE,SIGN_IN,SIGN_IN_WAIT,PROVIDER_WAIT,createSignInOptions} from '../signin-options.mjs';

// The launcher's own words for the one refusal this page shares with it: the cancelled sentence the
// browser sign-in seam already answers with. One action, one spelling: a second copy of the same
// sentence is a second thing that can stop being true. (`Sign out` used to be kept here beside it,
// for the button the signed-in panel drew; that button went with the panel, and the one sign-out in
// the product is the nav's, site/web.js:81.)
const CANCELLED='Sign-in cancelled.';
// The two sentences this page adds, both of them about a state the launcher has no surface for.
// Not-configuration is one state and carries the service's own sentence; the address is named
// only when this page is being read somewhere else, because that is the fact the service's
// sentence leaves out.
// WHICH ADDRESS THIS PAGE IS REGISTERED AT. A second first-party site serves this same module
// on its own origin - the corporate site at https://easter.company/account/ has been a registered
// redirect since 2026-10-27 - so the sentence that names the address is written from the page's
// own <meta name="easter-redirect-uri"> when it has one, and from this site's literal when it does
// not. Nothing else about the module is origin-dependent: the flow it completes was started by the
// page that started it, and the state carries which redirect that was.
const PAGE_REDIRECT=document.querySelector('meta[name="easter-redirect-uri"]')?.content?.trim()||REDIRECT_URI;
const WRONG_ADDRESS='Sign in at '+PAGE_REDIRECT+'.';
const AUTHORITY_REFUSED='Microsoft did not complete the sign-in.';

const root=document.getElementById('account-root');
const panel=document.getElementById('account-panel');
const alertBox=document.getElementById('account-error');
const waitHost=document.getElementById('account-wait');
const bridge=webAccount;
// Which whole answer is on screen, so a repaint caused by a busy flag does not rebuild it.
let shown=null,providerRead=0,options=null;
// The page's heading is the dialog's heading: one sentence, written in one file.
const heading=document.querySelector('.account-heading');
if(heading)heading.textContent=SIGN_IN_TITLE;

function element(tag,className,textContent){
 const node=document.createElement(tag);
 if(className)node.className=className;
 if(textContent!==undefined)node.textContent=textContent;
 return node;
}

// One alert region, cleared before every attempt and drawn once per refusal: the service's
// sentence first, then - when there is one - the detail underneath it, never as a competing
// message. `lines` is a string or a list of strings, and blank lines are dropped.
function problem(lines){
 const shownLines=[].concat(lines).filter(line=>typeof line==='string'&&line.trim());
 alertBox.replaceChildren(...shownLines.map(line=>element('p',null,line)));
 alertBox.hidden=!shownLines.length;
}
const clearProblem=()=>problem([]);
// A REFUSAL IS NOT A SIGN-IN, so it does not leave a return target behind: the request was not
// answered, and the next sign-in in this tab must not redeem an intent the player abandoned
// (site/auth-return.mjs, "A REFUSED SIGN-IN DROPS THE REQUEST"). A refusal still navigates nowhere,
// which is why nothing else below changes: the visitor stays on this page with the sentence.
function refused(lines){
 forgetTarget();
 problem(lines);
}

// THE BUSY STATE, which is the whole of what this page shows while a flow is in flight.
//
// Owen, 2026-10-26, after signing in for real: the page "should not show any content except a
// decorative and descriptive loading spinner while a sign-in / auth or sign up process is
// happening", and it must offer "nothing interactive that could start a second flow in parallel
// with the first". So the busy state is one decorative spinner and one describing sentence, and
// the heading, the options and every refusal are out of the way for as long as it lasts: the
// panel's own `data-busy` attribute is what hides them, because `display:none` takes the controls
// out of the tab order rather than merely out of sight.
//
// The spinner is the shared mark every other wait in this product paints (`.wait-feedback-mark`,
// site/desktop.css), including its reduced-motion form - a still gold ring, never nothing. The one
// sentence is the dialog's own wait line for the same action (site/signin-options.mjs), so the two
// surfaces say one thing about one flow and this page adds no words to the product. It is written
// here rather than through site/wait-feedback.mjs because that component adds a second line -
// "Still working. You can leave this open." - after ten seconds, and this state is one sentence.
//
// `flow` holds that sentence for the length of the flow and is the page's only record that one is
// in flight; every entry point below refuses to start a second while it is set.
let flow=null,busyLine=null;
function busyMark(){
 if(!waitHost||busyLine)return;
 const mark=element('span','wait-feedback-mark');
 mark.setAttribute('aria-hidden','true');
 busyLine=element('span','account-busy-line');
 waitHost.append(mark,busyLine);
 waitHost.setAttribute('role','status');
 waitHost.setAttribute('aria-live','polite');
 waitHost.setAttribute('aria-atomic','true');
}
function begin(line){
 if(!panel||flow)return;
 flow=line||SIGN_IN_WAIT;
 busyMark();
 // A refusal from the previous attempt is not carried into this one: the busy state shows one
 // sentence, and a stale error would be a second.
 clearProblem();
 panel.dataset.busy='true';
 // The live region is shown before the sentence is written into it, so a reader announces the
 // sentence rather than a region that appeared already full.
 if(waitHost)waitHost.hidden=false;
 if(busyLine)busyLine.textContent=flow;
}
function end(){
 flow=null;
 if(busyLine)busyLine.textContent='';
 if(waitHost)waitHost.hidden=true;
 if(panel)panel.dataset.busy='false';
}

function unavailable(){
 shown='unavailable';
 options=null;
 clearProblem();
 problem([NOT_CONFIGURED,WRONG_ADDRESS]);
 root.replaceChildren();
}

// THE SIGNED-IN ANSWER IS THE SITE ROOT, or the app that sent this tab here to sign in.
//
// Owen, 2026-10-26, signed in and looking at this page, asked for what it drew - the account's
// name, a note about Play and a sign-out button, with a heading over them - to be gone: the page
// "should redirect back to the / page once signed in. Do not show whatever this is." So this page
// has no signed-in state at all, and the note's sentence was deleted rather than moved: it has no
// surface here any more, and player-facing copy is Owen's to write. Every success funnels through
// here (the Microsoft callback, the in-place provider sign-in, the direct Company username/password
// form, and boot() re-validating a stored session), and every one of them leaves.
//
// THE ONE EXCEPTION IS A RETURN TARGET, Owen's other rule of the same day: "easter-co-smp.github.io
// should have generic flags to handle redirects and other e apps using the same auth flows." A tab
// that arrived from another household app carries that app's address - resolved and stored by
// site/auth-return.mjs when this page loaded - and a success takes it there instead. Reading the
// target deletes it, so it is answered once: a later sign-in in this tab goes to '/' as it always
// did. With no target, `takeTarget()` answers null and the destination is exactly what it was
// before, resolved from this page rather than written out, so one branch is the site root on
// easter-co-smp.github.io and on a preview server alike.
//
// `location.replace` rather than `assign`: the entry this page was opened on is replaced, so Back
// does not bounce the player into the page he has just been sent away from - which for a callback
// means the spent code and the address it arrived on are gone from the history too.
//
// Sign-out did not go with the panel (site/web.js:81). It is the nav's account menu on every page
// of the site, and that is the surface a signed-in visitor actually has.
function signedIn(){
 // Set before the navigation so a repaint caused by a broadcast from the seam cannot redraw the
 // options panel - or anything else - behind it.
 shown='in';
 options=null;
 clearProblem();
 // Nothing is left on screen for the frame before the new document takes over: the root is
 // emptied rather than filled, so this page paints no account, no note and no button of its own.
 root.replaceChildren();
 // On easter.company the session is written to the launcher's shared copy by message; leaving
 // before that lands would lose the sign-in (site/web-account.mjs, frameStorage).
 const leave=()=>location.replace(takeTarget()||new URL('../',location.href));
 const pending=bridge?.saved?.();
 if(pending)pending.then(leave);
 else leave();
}

// The signed-out answer is the shared panel, one node, whether or not the service has answered
// about the other providers yet: the Microsoft button and the direct Company sign-in never wait
// on a question about Google, Steam or Discord.
function signedOut(){
 shown='out';
 const read=++providerRead;
 options=createSignInOptions({
  onMicrosoft:()=>void startMicrosoft(),
  onProvider:provider=>void signInWithProvider(provider),
  onSubmit:(identifier,secret)=>void signInWithPassword(identifier,secret),
  // This page keeps one alert region for every failure it can draw, above the options, so the
  // panel's own refusals are drawn there rather than in a second slot below the fields.
  onProblem:lines=>problem(lines),
 });
 root.replaceChildren(options.node);
 // Every other provider the account service reports as configured. The provider buttons are the
 // same three the dialog draws, in the same order, and one the service does not offer is drawn
 // disabled with the dialog's own sentence rather than left out: the two surfaces show one list.
 void bridge.accountProviders().then(found=>{
  if(read!==providerRead||shown!=='out'||!options)return;
  options.setProviders(found?.providers||[]);
 },()=>{
  // Unavailable availability is not a failure of this page: Microsoft and the direct sign-in
  // stand, and the provider buttons say that is the one thing that could not be checked.
  if(read!==providerRead||shown!=='out'||!options)return;
  options.providersUnreadable();
 });
}

// Every entry point below opens the busy state, asks once and closes it, then either leaves for the
// site root (a success, see signedIn) or draws the refusal in the one alert region - in place, on
// this page, which a refusal must never cost a document load for. The only navigations on this
// page are therefore the two the product asks for: to Microsoft, and back to the site root.
//
// `starting` is what makes the start idempotent: boot() opens the busy state before its first
// paint when the page was handed a flow, so the button that arrives with ?provider=microsoft is
// already off screen by the time this runs, and nothing else can ask twice.
let starting=false;
async function startMicrosoft(){
 if(shown!=='out'||starting)return;
 starting=true;
 begin(SIGN_IN_WAIT);
 let result;
 try{result=await bridge.startMicrosoftSignIn();}
 finally{starting=false;}
 // On success the browser has left for Microsoft and this page is unloading; anything that
 // lands here is a refusal, including the two this page makes before asking anybody anything.
 end();
 if(result.ok)return;
 refused(result.error);
 paint();
}

async function signInWithProvider(provider){
 if(flow)return;
 clearProblem();
 begin(PROVIDER_WAIT);
 const outcome=await bridge.signInProvider(provider,false);
 end();
 // A completed provider sign-in has already been saved by the seam, and the state change is what
 // navigates to the site root; a refusal is drawn here, on this page, in place.
 if(outcome?.ok===false)refused(outcome.error||SIGN_IN.providerFailed);
 paint();
}

async function signInWithPassword(identifier,secret){
 if(flow)return;
 clearProblem();
 begin(SIGN_IN_WAIT);
 const outcome=await bridge.loginCompany(identifier,secret);
 end();
 if(outcome&&outcome.ok===false){
  refused(outcome.error||SIGN_IN.failed);
  // The attempt ended, so the page is back to its ordinary content - and the password the player
  // typed is not left on screen to be read over their shoulder.
  options?.clearPassword();
 }
 paint();
}

// The four possible answers to "what is in this page's address", in the order they matter. The
// callback comes first because it is what the player came back for.
async function boot(){
 // FIRST, before this page can answer anything: the return target an app sent this tab here to ask
 // for. It is stored now rather than when it is needed because the answer arrives later and
 // elsewhere - Microsoft returns to a fixed registered address, and a target cannot travel in the
 // callback's query string - and because a signed-in visitor is answered by the very first paint
 // below, which would otherwise navigate away before it was kept. No app or next parameter writes
 // nothing at all, which is every visit that is not from another app.
 rememberReturnTarget(location.search);
 const callback=readCallback(location.search);
 const handed=callback.kind==='none'&&new URLSearchParams(location.search).get('provider')==='microsoft';
 // A page that is mid-flow never shows its ordinary content, not even for the first frame: a
 // callback or a hand-off opens straight into the busy state, and the options are drawn only if
 // the flow ends without signing anybody in.
 if(callback.kind==='code'||callback.kind==='state-missing'||handed)begin(SIGN_IN_WAIT);
 paint();
 await bridge.ready;
 if(callback.kind==='refused'){
  // The authority's own word and, when it gave one, its own description. A cancelled sign-in is
  // the common case and says so in one line; anything else keeps the detail, because it is the
  // only thing that can tell a player whether to retry or to stop.
  stripAddress();
  refused(callback.error==='access_denied'?[CANCELLED]:[AUTHORITY_REFUSED,callback.description]);
  return;
 }
 if(callback.kind==='code'||callback.kind==='state-missing'){
  const result=await bridge.completeMicrosoftSignIn(location.search);
  // The flow is over, so the page returns to its ordinary content with the result: the account if
  // it signed in, the refusal in the alert region if it did not.
  end();
  // The code leaves the address bar and the history entry it was opened with. It is single use
  // and it is useless without the verifier, but nothing here needs to keep it, and a refreshed
  // page must not post it a second time.
  stripAddress();
  // A SUCCESS LEAVES THIS PAGE; A REFUSAL IS READ HERE AND THE PAGE STAYS. This used to call
  // paint() for both, and paint() answers a seam that holds an account by leaving for the site
  // root - so on a LINKING tab, which is signed in by definition, the refusal sentence was drawn
  // and then wiped by a navigation in the same breath (measured 2026-11-01). A refused link has
  // to be readable: the row it came from is one dialog away and nothing has changed. A sign-in
  // tab is signed out, so its panel is already drawn and `end()` brings it back; nothing here
  // needs to repaint it.
  if(result.ok)paint();
  else refused(result.error);
  return;
 }
 if(handed){
  await startMicrosoft();
  return;
 }
 if(bridge.getState().account)paint();
}

// The address this page answers for, with nothing after it: the redirect literal is a contract
// and the query string is not part of it.
function stripAddress(){
 if(location.search||location.hash)history.replaceState(null,'',location.pathname);
}

// The account seam's own state decides which whole answer is on screen. A flow in flight is the
// exception: while one runs none of these answers is on screen at all - the busy state is.
//
// THAT EXCEPTION IS A GUARD HERE, NOT ONLY A COMMENT. The seam publishes the account a tab
// already holds on its first frame (site/web-account.mjs paints the stored session before its
// first await), and this function answers a published account by leaving for the site root. On an
// ordinary sign-in that costs nothing - a tab coming here to sign in holds no session - but the
// LINKING case is a tab that is already signed in and is on this page only to finish attaching a
// provider. Without this guard the seam's own broadcast navigated away mid-flow, so the exchange
// was never posted and a Microsoft link could not complete on any web surface (measured
// 2026-11-01 in tests/account-linking-browser.mjs). A flow now owns the page until every entry
// point below ends it and then paints the answer.
function paint(next=bridge.getState()){
 if(flow)return;
 const key=next.account?'in':'out';
 if(key!==shown){
  if(key==='in')signedIn();
  else if(shown!=='unavailable')signedOut();
 }
}

// The dispatch is last on purpose: every answer this page can draw is declared above it, so the
// first paint cannot run into a binding that does not exist yet.
if(!root||!alertBox){
 // The page's own markup is missing, and there is nowhere a sentence could be read.
}else if(!bridge||location.pathname!==ACCOUNT_PATH){
 // Two ways to be in the wrong place, and one answer for both. site/ is bundled into the launcher
 // as well as served as the website, and this page is a browser page, so without the browser
 // account seam there is nothing here that could sign anybody in. And the flow belongs to one
 // address: /account/index.html, a mirror of the site and the launcher's bundled copy of site/
 // all answer here, and none of them is the literal Microsoft has registered. A Microsoft button
 // in either case would send the authority a URI nobody registered and fail after the player had
 // already signed in, so the page says which address it signs in at and offers nothing.
 unavailable();
}else{
 // A sign-out finished elsewhere in the page (the account menu), a session expired, or a provider
 // sign-in completed: the account view follows the seam rather than guessing.
 //
 // BOOT FIRST, SUBSCRIBE SECOND. `subscribe` answers with the state the seam already holds,
 // synchronously, and on a LINKING tab that state is the account the tab is signed in to - which
 // paint() answers by leaving for the site root. Subscribing first therefore navigated away
 // before boot() had opened the flow that owns the page, so the callback's exchange was never
 // sent and no Microsoft link could finish on a web surface (measured 2026-11-01, and the reason
 // paint() carries a flow guard at all). boot() runs to its first await before it returns to
 // here, so its begin() has already claimed the page by the time the subscription's first answer
 // arrives; an ordinary page, and an ordinary sign-in callback, still paint exactly as before.
 void boot();
 bridge.subscribe(paint);
}
