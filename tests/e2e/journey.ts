import type { Browser } from 'playwright-core';
import type { D1Database } from '@cloudflare/workers-types';
import { strict as assert } from 'node:assert';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import { identity, bindings, type syntheticProvider } from './provider';
export async function runBrowserJourney({browser,base,db,provider,dir,restart}:{browser:Browser;base:string;db:D1Database;provider:ReturnType<typeof syntheticProvider>;dir:string;restart():Promise<void>}) {
 const periodFrom=new Date(provider.state.origin).toISOString(),periodTo=new Date(provider.state.origin+60000).toISOString();
 const seoulMinute=(iso:string)=>new Date(Date.parse(iso)+9*3600000).toISOString().slice(0,16);
 const context=await browser.newContext({viewport:{width:1280,height:900}}),errors:string[]=[];
 await context.addInitScript(at=>{Date.now=()=>at;},provider.state.origin);
 const page=await context.newPage(),origin=new URL(base).origin;
 let oauthCode='synthetic-code';
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin===origin&&u.pathname==='/v1/slack/install') {
   const response=await route.fetch({maxRedirects:0});const authorize=new URL(response.headers().location);
   assert.equal(authorize.origin+authorize.pathname,'https://slack.com/oauth/v2/authorize');
   return route.fulfill({status:302,headers:{Location:`${origin}/v1/slack/oauth/callback?code=${oauthCode}&state=${authorize.searchParams.get('state')}`}});
  }
  if(u.origin===origin)return route.continue();
  errors.push(`Blocked browser egress: ${u.origin}${u.pathname}`); console.error(errors.at(-1)); await route.abort();
 });
 const wait=async(label:string,check:()=>Promise<boolean>)=>{const end=Date.now()+45000;while(!await check()){if(Date.now()>end)throw Error(`Timed out: ${label}`);await sleep(100);}};
 const api=async(path:string,method='GET',data?:unknown,expected:number|null=200)=>{
  const r=await page.evaluate(async({url,method,data})=>{const response=await fetch(url,{method,credentials:'same-origin',headers:{'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});return {status:response.status,body:await response.json()};},{url:`${origin}/v1/${path}`,method,data});
  if(expected===null)return r;
  assert.equal(r.status,expected,`${method} ${path}: ${JSON.stringify(r.body)}`);return r.body;
 };
 const submit=async(name:string,values:Record<string,string>,button=name)=>{
  const form=page.getByRole('form',{name,exact:true});for(const [label,value] of Object.entries(values))await form.getByLabel(label,{exact:true}).fill(value);
  await form.getByRole('button',{name:button,exact:true}).click();
 };
 const openWorkspace=async(name:string)=>{
  const nav=page.getByRole('navigation',{name:'워크스페이스 메뉴'});
  await nav.getByRole('link',{name,exact:true}).click();
  await page.getByRole('heading',{name,exact:true,level:1}).waitFor();
  assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('aria-current'),'page');
 };
 const connectWorkspace=async(workspace:string)=>{
  const disconnected=page.getByText('미연결',{exact:true});
  assert.equal(await disconnected.getAttribute('data-tone'),'danger');
  const [slack]=await Promise.all([
   context.waitForEvent('page'),
   page.getByRole('link',{name:'Slack 연결하기',exact:true}).click(),
  ]);
  await slack.getByText('연결됨',{exact:true}).waitFor();
  await page.getByText('연결됨',{exact:true}).waitFor();assert.equal((await api('slack/connection')).workspace.name,workspace);
  assert.equal(await page.getByText('연결됨',{exact:true}).getAttribute('data-tone'),'success');
  await slack.close();
 };
 const assertNoPageOverflow=async()=>{
  // On failure, name what sticks out past the viewport so the layout bug is findable.
  const wide=await page.evaluate(()=>{const w=document.documentElement.clientWidth;const name=(e:Element)=>`${e.tagName.toLowerCase()}.${Array.from(e.classList).join('.')}`;return document.documentElement.scrollWidth<=w?null:[`scrollWidth ${document.documentElement.scrollWidth}`,...Array.from(document.querySelectorAll('body *')).filter(e=>e.getBoundingClientRect().right>w).slice(0,5).map(e=>`${name(e)} ${Math.round(e.getBoundingClientRect().right)}px`),...Array.from(document.querySelectorAll('body *')).filter(e=>e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).overflowX==='visible').slice(-5).map(e=>`${name(e)} content ${e.scrollWidth}/${e.clientWidth}`)];});
  assert.equal(wide,null,`Page must fit a 320px viewport: ${wide?.join(', ')}`);
 };
 const password='synthetic e2e passphrase';
 const signIn=async(email:string)=>{
  const mails=provider.state.mailCount;
  await submit('교수 로그인',{'이메일':email,'비밀번호':password},'로그인');
  await page.getByRole('heading',{name:'내 수업',exact:true}).waitFor();
  assert.equal(provider.state.mailCount,mails,'Password sign-in should not request a code');
 };
 const setPassword=async(email:string,signup:boolean)=>{
  const mails=provider.state.mailCount;
  await page.getByRole('link',{name:signup?'교수 회원가입':'비밀번호 재설정',exact:true}).click();
  await page.getByRole('heading',{name:signup?'교수 회원가입':'비밀번호 재설정',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,signup?'/signup':'/password-reset');
  await page.getByLabel('이메일',{exact:true}).fill(email);
  await page.getByRole('button',{name:'인증 코드 받기',exact:true}).click();
  await wait('password setup email',async()=>provider.state.mailCount>mails);
  await page.getByLabel('인증 코드 6자리',{exact:true}).fill(provider.state.code);
  assert.equal(await page.getByLabel('새 비밀번호',{exact:true}).count(),0);
  await page.getByRole('button',{name:'인증 코드 확인',exact:true}).click();
  await page.getByLabel('새 비밀번호',{exact:true}).fill(password);
  assert.equal(await page.getByLabel('인증 코드 6자리',{exact:true}).count(),0);
  const save=page.getByRole('button',{name:signup?'가입 완료':'비밀번호 저장',exact:true});
  const confirmation=page.getByLabel('비밀번호 확인',{exact:true});
  await confirmation.fill('different e2e passphrase');
  await save.click();
  await page.getByRole('alert').filter({hasText:'일치하지 않습니다'}).waitFor();
  await confirmation.fill(password);
  await save.click();
  await page.getByText('비밀번호를 설정했습니다. 새 비밀번호로 로그인해 주세요.',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'교수 로그인',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/login');
  await api('auth/me','GET',undefined,401);
 };
 const brandPosition=async()=>page.getByRole('link',{name:'TeamPlanet 홈',exact:true}).evaluate(brand=>{
  const {x,y}=brand.getBoundingClientRect();
  return {x,y};
 });
 try{
  await page.setViewportSize({width:320,height:900});
  const landing=await page.goto(base);
  assert.ok(landing && landing.ok());
  assert.match(await landing.text(),/<h1[\s>]/,'The landing heading must be rendered by the Worker');
  await page.getByRole('heading',{level:1,name:/협업의 근거를 찾으세요/}).waitFor();
  assert.equal(await page.getByRole('link',{name:'교수 로그인',exact:true}).getAttribute('href'),'/login');
  await page.getByRole('heading',{name:'학생 이용 안내',exact:true}).waitFor();
  await assertNoPageOverflow();
  await page.setViewportSize({width:1280,height:900});
  const desktopLayout=await page.evaluate(()=>{
   const footer=document.querySelector('.public-footer')!;
   const button=document.querySelector('.public-cta')!.getBoundingClientRect();
   const main=document.querySelector('main')!.getBoundingClientRect();
   const hero=document.querySelector('.public-hero')!.getBoundingClientRect();
   return {footerFullWidth:footer.getBoundingClientRect().width===document.body.getBoundingClientRect().width,
    footerBorder:getComputedStyle(footer).borderTopWidth,buttonHeight:button.height,centerDelta:(hero.top+hero.bottom-main.top-main.bottom)/2};
  });
  assert.equal(desktopLayout.footerFullWidth,true);
  assert.equal(desktopLayout.footerBorder,'1px');
  assert.ok(desktopLayout.buttonHeight>=70);
  assert.ok(Math.abs(desktopLayout.centerDelta)<=1);
  const homeBrand=await brandPosition();
  await page.getByRole('link',{name:'교수 로그인',exact:true}).click();
  await page.getByRole('heading',{name:'교수 로그인',exact:true}).waitFor();
  assert.deepEqual(await brandPosition(),homeBrand);
  await page.getByRole('link',{name:'교수 회원가입',exact:true}).click();
  await page.getByRole('heading',{name:'교수 회원가입',exact:true}).waitFor();
  assert.deepEqual(await brandPosition(),homeBrand);
  await page.getByRole('link',{name:'로그인으로 돌아가기',exact:true}).click();
  await page.getByRole('link',{name:'비밀번호 재설정',exact:true}).click();
  await page.getByRole('heading',{name:'비밀번호 재설정',exact:true}).waitFor();
  assert.deepEqual(await brandPosition(),homeBrand);
  console.log('PASS TeamPlanet logo stays at the same coordinates on landing, login, signup and reset');
  console.log('PASS centered landing, full-width footer, larger sign-in button and no overflow at 320px');

  const workspaceEntry=await page.goto(`${base}workspace`);
  assert.equal(await workspaceEntry?.headerValue('cache-control'),'no-store');
  assert.equal(await workspaceEntry?.headerValue('referrer-policy'),'same-origin');
  await page.setViewportSize({width:320,height:900});
  await page.getByRole('heading',{name:'교수 로그인',exact:true}).waitFor();
  await assertNoPageOverflow();
  await setPassword(identity.email,false);
  await signIn(identity.email);
  await page.setViewportSize({width:1280,height:900});
  assert.equal((await context.cookies()).some(c=>c.name==='__Host-teamplanet_session'&&c.secure&&c.httpOnly),true);
  assert.equal((await api('auth/me')).professor.id,identity.professor);
  console.log('PASS legacy professor sets a password by email and signs in with the same account and a hardened session');
  const connectSlack=page.getByRole('link',{name:'Slack 연결하기',exact:true});
  await connectSlack.waitFor();
  await connectSlack.click();
  await page.getByRole('heading',{name:'수업 관리',exact:true,level:1}).waitFor();
  assert.equal(new URL(page.url()).hash,'#slack-setup-title');
  await connectWorkspace('합성 워크스페이스');
  const createCourse=page.getByRole('form',{name:'수업 만들기',exact:true});await createCourse.getByLabel('수업 이름',{exact:true}).fill('합성 E2E 수업');await createCourse.getByRole('button',{name:'만들기',exact:true}).click();
  const period=page.getByRole('form',{name:'수업 기간',exact:true});
  // #103: a new course starts filled with a 14-week semester; a semester card and "직접 고르기" switch it.
  await period.getByText(/\(\d+일\)/).waitFor();
  await period.getByRole('button',{name:/^\d{4}년 [12]학기/}).last().click();
  await period.getByText(/\(9[0-9]일\)/).waitFor();
  await period.getByRole('button',{name:/^직접 고르기/}).click();
  await period.getByText('시작일을 고르세요',{exact:true}).waitFor();
  // Two-month calendar: click the first day, then the last (moving months as needed). The course runs 0시 to 24시 (23:59) Seoul time.
  const startDay=seoulMinute(new Date(provider.state.origin-86400000).toISOString()).slice(0,10),endDay=seoulMinute(new Date(provider.state.origin+60*86400000).toISOString()).slice(0,10);
  const startsAt=new Date(`${startDay}T00:00:00+09:00`).toISOString(),endsAt=new Date(`${endDay}T23:59:00+09:00`).toISOString();
  const pickDay=async(day:string)=>{
   for(let i=0;i<24&&!(await period.locator(`[data-date="${day}"]`).count());i++){
    const first=(await period.locator('[data-date]').first().getAttribute('data-date'))??'';
    await period.getByRole('button',{name:day<first?'왼쪽 달력 이전 달':'왼쪽 달력 다음 달',exact:true}).click();
   }
   await period.locator(`[data-date="${day}"]`).click();
  };
  await pickDay(startDay);await pickDay(endDay);
  await period.getByText(/\(\d+일\)/).waitFor();
  await period.getByRole('button',{name:'저장',exact:true}).click();
  // #94: no version to type; a new course uses the one form "test".
  await wait('period saved',async()=>(await db.prepare('SELECT consent_version FROM courses WHERE professor_id=?').bind(identity.professor).first<any>())?.consent_version==='test');
  const course:any=await db.prepare('SELECT * FROM courses WHERE professor_id=?').bind(identity.professor).first();
  const savedPilot=await api(`courses/${course.id}/pilot`);
  assert.equal(savedPilot.startsAt,startsAt);
  assert.equal(savedPilot.endsAt,endsAt);
  await page.getByRole('group',{name:'분석에 사용할 역량',exact:true}).getByRole('checkbox').first().check();
  await page.getByRole('region',{name:'분석 역량',exact:true}).getByRole('button',{name:'저장',exact:true}).click();
  await wait('rubric',async()=>Boolean(await db.prepare('SELECT 1 FROM course_rubric_settings WHERE course_id=?').bind(course.id).first()));
  await page.getByRole('button',{name:'팀 추가',exact:true}).click();
  const teamForm=page.getByRole('form',{name:'팀 추가',exact:true});
  await teamForm.getByRole('button',{name:'팀 개수 늘리기',exact:true}).click();
  await teamForm.getByRole('button',{name:'2팀 만들기',exact:true}).waitFor();
  await teamForm.getByRole('button',{name:'팀 개수 줄이기',exact:true}).click();
  await teamForm.getByText('팀 이름 또는 기존 Slack 채널 지정',{exact:true}).click();
  await teamForm.getByLabel('팀 1 이름',{exact:true}).fill('합성 E2E 팀');
  await teamForm.getByRole('button',{name:'1팀 만들기',exact:true}).click();
  await page.getByRole('list',{name:'팀 목록'}).getByText('합성 E2E 팀',{exact:true}).waitFor();
  const team:any=await db.prepare('SELECT * FROM teams WHERE course_id=?').bind(course.id).first();await api(`teams/${team.id}/activate`,'POST',{},409);
  const unusedTeam = await api('teams', 'POST', { courseId: course.id, workspaceId: team.workspace_id, name: '합성 삭제용 팀' }, 201);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  const unusedTeamRow = page.getByRole('list',{name:'팀 목록'}).getByRole('button',{name:/^합성 삭제용 팀/});
  await unusedTeamRow.click();
  await page.getByRole('button',{name:'팀 삭제',exact:true}).click();
  await page.getByRole('dialog',{name:'합성 삭제용 팀 삭제'}).getByRole('button',{name:'팀 삭제 확인',exact:true}).click();
  await unusedTeamRow.waitFor({state:'detached'});
  // The row can leave the list while it redraws, so wait for the delete itself rather than assume it landed.
  await wait('unused team deleted',async()=>!(await db.prepare('SELECT 1 FROM teams WHERE id=?').bind(unusedTeam.id).first()));


  await page.setViewportSize({width:320,height:900});
  const menu=page.getByRole('navigation',{name:'워크스페이스 메뉴'});
  const openMenu=page.getByRole('button',{name:'워크스페이스 메뉴 열기',exact:true});
  const closeMenu=page.getByRole('button',{name:'워크스페이스 메뉴 닫기',exact:true});
  const participants=menu.getByRole('link',{name:'학생 관리',exact:true});
  await openMenu.waitFor();
  await menu.waitFor({state:'hidden'});
  assert.equal(await openMenu.getAttribute('aria-expanded'),'false');
  await assertNoPageOverflow();
  await openMenu.press('Enter');
  await closeMenu.waitFor();
  assert.equal(await closeMenu.getAttribute('aria-expanded'),'true');
  assert.equal(await menu.getByRole('link',{name:'수업 관리',exact:true}).getAttribute('aria-current'),'page');
  await assertNoPageOverflow();
  await participants.press('Escape');
  await openMenu.waitFor();
  await menu.waitFor({state:'hidden'});
  assert.ok(await openMenu.evaluate(button=>document.activeElement===button),'Escape must return focus to the menu button');
  await openMenu.press('Enter');
  await participants.click();
  await page.getByRole('heading',{name:'학생 관리',exact:true,level:1}).waitFor();
  await menu.waitFor({state:'hidden'});
  await wait('scoped team',async()=>new URL(page.url()).searchParams.get('team')===team.id);
  await page.locator('#student-consent-section > summary').click();
  await page.locator('.qa-collection summary').click();
  await page.getByRole('heading',{name:/^수집 상태/}).waitFor();
  await assertNoPageOverflow();
  await openMenu.press('Enter');
  assert.equal(await participants.getAttribute('aria-current'),'page');
  await page.setViewportSize({width:1280,height:900});
  console.log('PASS responsive workspace: keyboard menu, selected route and scoped team at 320px');

  const jumpButton=page.getByRole('button',{name:'빠른 이동',exact:true});
  const quickJump=page.getByRole('dialog',{name:'빠른 이동',exact:true});
  const jumpSearch=quickJump.getByLabel('이동할 메뉴 검색',{exact:true});
  const workspaceDocument=await page.evaluate(()=>performance.timeOrigin);
  await jumpButton.press('Control+k');
  await jumpSearch.press('Control+k');
  await quickJump.waitFor({state:'hidden'});
  assert.ok(await jumpButton.evaluate(button=>document.activeElement===button),'The shortcut must close quick jump and restore focus');
  await jumpButton.press('Control+k');
  await jumpSearch.fill('팀 분석');
  await jumpSearch.press('Enter');
  await page.getByRole('heading',{name:'팀 분석',exact:true,level:1}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('team'),team.id);
  assert.equal(await page.evaluate(()=>performance.timeOrigin),workspaceDocument,'Quick jump must keep the current document');
  await openWorkspace('학생 관리');
  assert.equal(await page.evaluate(()=>performance.timeOrigin),workspaceDocument,'Workspace menu must keep the current document');
  await page.goBack();
  await page.getByRole('heading',{name:'팀 분석',exact:true,level:1}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('course'),course.id);
  assert.equal(new URL(page.url()).searchParams.get('team'),team.id);
  await page.goForward();
  await page.getByRole('heading',{name:'학생 관리',exact:true,level:1}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('team'),team.id);
  assert.equal(await page.evaluate(()=>performance.timeOrigin),workspaceDocument,'History navigation must keep the current document');
  console.log('PASS workspace quick jump and browser Back/Forward preserve the selected scope without a document reload');

  // #96: students are added and placed in 학생 관리; the add panel is open because the course has no students yet.
  await openWorkspace('학생 관리');
  await page.getByRole('button',{name:'이름 직접 입력',exact:true}).click();
  const addStudents=page.getByRole('form',{name:'학생 추가',exact:true});await addStudents.getByLabel('학생 이름',{exact:true}).fill('합성 E2E 학생');await addStudents.getByRole('button',{name:'추가',exact:true}).click();
  await page.getByRole('group',{name:'배치할 팀',exact:true}).getByRole('button',{name:/^합성 E2E 팀/}).click();
  await page.getByRole('button',{name:'합성 E2E 학생',exact:true}).click();await page.getByRole('button',{name:'저장 (1명)',exact:true}).click();
  await page.getByRole('button',{name:'합성 E2E 학생 (합성 E2E 팀)',exact:true}).waitFor();
  const student:any=await db.prepare('SELECT * FROM students WHERE course_id=?').bind(course.id).first();
  assert.equal(await db.prepare('SELECT 1 FROM student_slack_mappings WHERE student_id=?').bind(student.id).first(),null,'placement does not need a Slack account');
  const unusedStudent = await api(`courses/${course.id}/students`, 'POST', { displayName: '합성 삭제용 학생' }, 201);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await page.getByRole('button',{name:'학생 삭제',exact:true}).click();
  const deleteStudent = page.getByRole('button',{name:'합성 삭제용 학생 삭제',exact:true});
  await deleteStudent.click();
  const deleteDialog = page.getByRole('dialog',{name:'합성 삭제용 학생 학생 삭제'});
  await deleteDialog.getByRole('button',{name:'취소',exact:true}).click();
  assert.ok(await db.prepare('SELECT 1 FROM students WHERE id=?').bind(unusedStudent.id).first());
  await deleteStudent.click();
  await deleteDialog.getByRole('button',{name:'학생 삭제 확인',exact:true}).click();
  await deleteStudent.waitFor({state:'detached'});
  // The chip also leaves the accessibility tree while the confirm dialog is open, so wait for the delete itself.
  await wait('unused student deleted',async()=>!(await db.prepare('SELECT 1 FROM students WHERE id=?').bind(unusedStudent.id).first()));
  await page.getByRole('button',{name:'삭제 완료',exact:true}).click();
  // #93: in class the student fills in the course QR form; the professor's confirmation fills the roster entry of the same name.
  const anonymous=await browser.newContext();await anonymous.addInitScript(at=>{Date.now=()=>at;},provider.state.origin);
  const studentPage=await anonymous.newPage();
  await page.getByRole('button',{name:'QR 띄우기',exact:true}).click();
  const joinUrl=await page.getByRole('img',{name:'수업 참여 QR',exact:true}).locator('xpath=..').getByRole('link').getAttribute('href');assert.ok(joinUrl);
  await page.getByRole('button',{name:'팝업 닫기',exact:true}).click();
  await studentPage.goto(joinUrl);
  await studentPage.getByLabel('학번',{exact:true}).fill('20269999');await studentPage.getByLabel('이름',{exact:true}).fill('합성 E2E 학생');
  await studentPage.getByLabel('학과',{exact:true}).fill('합성학과');await studentPage.getByLabel('학년',{exact:true}).selectOption('3');
  await studentPage.getByLabel('Slack 계정 메일',{exact:true}).fill('e2e-student@example.invalid');
  await studentPage.getByRole('button',{name:'제출',exact:true}).click();await studentPage.getByText(/제출했습니다/).waitFor();
  const inquiryUrl=await studentPage.locator('main a.text-link').getAttribute('href');assert.ok(inquiryUrl?.includes('/inquiries#'));
  // #72: the personality test follows the form; only factor sums are kept, for matching.
  for(let i=0;i<20;i++)await studentPage.locator('.personality-item').nth(i).getByRole('radio',{name:'보통이다',exact:true}).check();
  await studentPage.getByRole('button',{name:'검사 제출',exact:true}).click();await studentPage.getByRole('heading',{name:'내 성격 검사 결과',exact:true}).waitFor();
  await page.getByRole('button',{name:'확정 (1명)',exact:true}).click();await page.getByText('1명을 확정했습니다.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'QR 닫기',exact:true}).click();
  assert.deepEqual((await db.prepare('SELECT id, student_number FROM students WHERE course_id=?').bind(course.id).all()).results,[{id:student.id,student_number:'20269999'}]);
  assert.equal((await db.prepare('SELECT extraversion FROM personality_profiles WHERE access_hash=(SELECT access_hash FROM students WHERE id=?)').bind(student.id).first<any>())?.extraversion,12);
  // #73: the professor's approved proposal becomes the placement.
  const matching=page.getByRole('region',{name:/^팀 매칭/});
  await matching.getByRole('button',{name:'자동 매칭 제안',exact:true}).click();await matching.getByText('회피 요청 충돌 없음',{exact:true}).first().waitFor();
  await matching.getByRole('button',{name:'승인',exact:true}).click();await matching.getByText('학생 1명의 팀 배치를 승인했습니다.',{exact:true}).waitFor();
  console.log('PASS course QR registration is merged into the roster only after the professor confirms; the test feeds an approved matching');
  // The Slack account is linked in its own section; the one same-named account is preselected.
  const slackLinks=page.getByRole('region',{name:'Slack 계정 연결',exact:true});
  await slackLinks.locator('summary').click();
  assert.equal(await slackLinks.getByLabel('합성 E2E 학생의 Slack 계정',{exact:true}).inputValue(),identity.user);
  await slackLinks.getByRole('button',{name:'연결 (1명)',exact:true}).click();
  await slackLinks.waitFor({state:'detached'});
  assert.equal((await db.prepare('SELECT slack_user_id FROM student_slack_mappings WHERE student_id=?').bind(student.id).first<any>())?.slack_user_id,identity.user,'Slack name auto-mapping');
  // #94: the signed forms go up as one PDF; every student still without consent starts checked.
  await openWorkspace('학생 관리');
  const consentSection = page.locator('#student-consent-section');
  await consentSection.waitFor();
  if (await consentSection.getAttribute('open') === null) await consentSection.locator(':scope > summary').click();
  await page.getByRole('button',{name:'동의서 PDF 등록',exact:true}).click();
  await page.getByLabel('동의서 PDF',{exact:true}).setInputFiles({name:'합성 동의서.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\n%synthetic e2e consent form\n%%EOF')});
  await page.getByRole('button',{name:'동의서 올리기 (1명)',exact:true}).click();await page.getByText('1명의 동의를 기록했습니다.',{exact:true}).waitFor();
  const evidence:any=await db.prepare('SELECT e.evidence_ref FROM consent_history h JOIN consent_evidence e ON e.history_id=h.id WHERE h.student_id=?').bind(student.id).first();
  assert.match(evidence?.evidence_ref??'',/^consent_document:consent_document_/);
  const pdfHref=await page.getByRole('list',{name:'올린 동의서',exact:true}).getByRole('link').getAttribute('href');assert.ok(pdfHref);
  const pdf=await page.evaluate(async url=>{const r=await fetch(url,{credentials:'same-origin'});return {status:r.status,cache:r.headers.get('cache-control'),text:await r.text()};},origin+pdfHref);
  assert.equal(pdf.status,200);assert.equal(pdf.cache,'no-store');assert.ok(pdf.text.startsWith('%PDF-'));
  assert.equal((await studentPage.request.get(origin+pdfHref)).status(),401);
  await page.locator('.qa-collection summary').click();
  await page.getByRole('heading',{name:/^수집 상태/}).waitFor();
  assert.equal((await studentPage.request.get(`${origin}/v1/courses`)).status(),401);
  const movedTeam = await api('teams', 'POST', { courseId: course.id, workspaceId: team.workspace_id, name: '합성 이동 팀' }, 201);
  const historyBeforeMove = (await db.prepare('SELECT id, team_id, course_id, status FROM consent_history ORDER BY id').all()).results;
  await api(`teams/${movedTeam.id}/members/${student.id}`, 'PUT', { workspaceId: team.workspace_id });
  await api(`teams/${movedTeam.id}/members/${student.id}`, 'DELETE');
  await api(`teams/${team.id}/members/${student.id}`, 'PUT', { workspaceId: team.workspace_id });
  assert.deepEqual((await db.prepare('SELECT id, team_id, course_id, status FROM consent_history ORDER BY id').all()).results, historyBeforeMove);
  console.log('PASS the consent PDF records the grant and its history survives team moves and unassignment');
  await page.getByRole('button',{name:'새로고침',exact:true}).click();await page.getByRole('button',{name:'합성 E2E 팀 수집 활성화 요청',exact:true}).click();
  await wait('activated',async()=>(await db.prepare('SELECT collection_status FROM teams WHERE id=?').bind(team.id).first<any>())?.collection_status==='active');
  assert.equal(provider.state.modelCalls.length,0);provider.state.enabled=true;provider.state.now+=120000;
  console.log('PASS OAuth/state, course/team/student/mapping/consent PDF, pre-consent rejection');
  await openWorkspace('학생 문의');
  await page.getByLabel('접수 후 답변 기한·자동 삭제 일수 n',{exact:true}).fill('2');await page.getByRole('button',{name:'문의 기한 저장',exact:true}).click();
  await studentPage.goto(inquiryUrl!);await studentPage.getByLabel('문의 내용',{exact:true}).fill('합성 문의: 피드백 전달 방법을 확인합니다.');await studentPage.getByRole('button',{name:'문의 접수',exact:true}).click();await studentPage.getByText(/접수했습니다/).waitFor();
  await page.getByRole('button',{name:'새로고침',exact:true}).click();await page.getByLabel('답변',{exact:true}).fill('합성 답변: 최신 리포트로 안내합니다.');await page.getByRole('button',{name:'답변 저장',exact:true}).click();
  await page.getByRole('button',{name:'답변 완료 1',exact:true}).click();
  await page.getByText('합성 답변: 최신 리포트로 안내합니다.',{exact:true}).waitFor();
  await studentPage.getByRole('button',{name:'새로고침',exact:true}).click();await studentPage.getByText(/합성 답변: 최신 리포트로 안내합니다/).waitFor();await anonymous.close();
  // The period is chosen automatically from activation to a minute ago, so move the page clock past the synthetic message.
  await page.evaluate(at=>{Date.now=()=>at;},provider.state.now);
  await openWorkspace('팀 분석');
  // 수업 > 팀: the course is chosen in a select, then the team is a button (a course with one team picks it).
  const analysisCourse=page.getByRole('combobox',{name:'수업',exact:true});
  if(await analysisCourse.inputValue()!==team.course_id) await analysisCourse.selectOption(team.course_id);
  const teamChoice=page.getByRole('group',{name:'팀',exact:true}).getByRole('button',{name:new RegExp(`^${team.name}`)});
  await teamChoice.waitFor();
  if(await teamChoice.getAttribute('aria-pressed')!=='true') await teamChoice.click();
  await page.getByRole('button',{name:'기간 대화 확인',exact:true}).click();
  await wait('history coverage',async()=>Boolean(await db.prepare("SELECT 1 FROM collection_coverage WHERE team_id=? AND status='complete'").bind(team.id).first()));
  await page.getByRole('button',{name:'분석 실행',exact:true}).click();await wait('A/B/C Queue',async()=>Boolean(await db.prepare("SELECT 1 FROM analysis_runs WHERE team_id=? AND status='awaiting_professor'").bind(team.id).first()));
  await page.getByRole('heading',{name:'결과와 원문 근거',exact:true}).waitFor();const run:any=await db.prepare('SELECT id FROM analysis_runs WHERE team_id=?').bind(team.id).first();const artifacts=await api(`analysis-runs/${run.id}/artifacts`);assert.equal(artifacts.candidate.assessments.length,1);assert.ok(provider.state.imageCalls>0);
  await page.getByRole('button',{name:'근거 1 확인',exact:true}).click();await page.getByRole('button',{name:'원문·스레드 문맥 1',exact:true}).click();await page.locator('.result-context article').first().waitFor();
  await page.getByLabel('검토·변경 사유',{exact:true}).fill('합성 원문·반례·한계를 확인했습니다.');await page.locator('.professor-finalization input[type=checkbox]').check();await page.getByRole('button',{name:'교수 판단 확정',exact:true}).click();await page.getByText(/교수 확인 완료/).first().waitFor();
  const printLink=page.getByRole('link',{name:'이 학생 리포트 미리보기',exact:true});
  await printLink.waitFor();
  const reportPage=await context.newPage();
  const reportEntry=await reportPage.goto(origin+(await printLink.getAttribute('href'))!);
  assert.equal(await reportEntry?.headerValue('cache-control'),'no-store');
  assert.equal(await reportEntry?.headerValue('referrer-policy'),'no-referrer');
  await reportPage.locator('.report-document').waitFor();
  assert.equal(new URL(reportPage.url()).search,'');
  await reportPage.getByRole('checkbox').check();
  await reportPage.evaluate(()=>{window.print=()=>{};});
  await reportPage.getByRole('button',{name:'원문 재검증 후 인쇄·PDF 저장',exact:true}).click();
  await reportPage.locator('.print-authorized .report-document').waitFor();
  await reportPage.pdf({path:join(dir,'synthetic-report.pdf'),format:'A4',preferCSSPageSize:true});
  assert.equal(await reportPage.locator('.report-document').count(),0);
  await reportPage.close();
  console.log('PASS History -> native Queue -> A/B/C with image -> source review -> professor finalization -> verified PDF');
  await restart();
  const original=await api(`analysis-runs/${run.id}/assessments`);assert.equal(original.status,'finalized');
  await api(`courses/${course.id}/rubric`,'PUT',{rubricVersion:'communication-v1',selectedCompetencies:['clarity','information_sharing','feedback_alignment','decision_execution']});
  provider.state.correction=true;
  const range={teamId:team.id,from:periodFrom,to:periodTo,timezone:'Asia/Seoul'};
  const next=await api('analysis-runs','POST',{...range,idempotencyKey:crypto.randomUUID()},202);
  await wait('four competencies and correction loop',async()=>(await db.prepare('SELECT status FROM analysis_runs WHERE id=?').bind(next.id).first<any>())?.status==='awaiting_professor');
  const multi=await api(`analysis-runs/${next.id}/assessments`);assert.equal(multi.artifacts.candidate.assessments.length,4);assert.ok(multi.artifacts.correction);
  const finalRequest={requestId:crypto.randomUUID(),expectedRunVersion:multi.version,artifactHash:multi.artifactHash,
   decisions:multi.artifacts.candidate.assessments.map((r:any)=>({studentId:r.studentId,key:r.key,judgement:r.judgement,narrative:r.narrative,reason:'합성 근거·한계·이견을 확인했습니다.'})),
   reviewedStudentIds:[student.id],reviewedEvidenceIds:multi.artifacts.evidence.map((e:any)=>e.id),reviewedIssueIds:['issue_scope'],limitationsReviewed:true,finalDecisionConfirmed:true};
  await api(`analysis-runs/${next.id}/finalize`,'POST',{...finalRequest,reviewedEvidenceIds:[]},409);
  const races=await Promise.all([api(`analysis-runs/${next.id}/finalize`,'POST',finalRequest,null),
   api(`analysis-runs/${next.id}/finalize`,'POST',{...finalRequest,requestId:crypto.randomUUID()},null)]);
  assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);assert.equal((await api(`analysis-runs/${next.id}/reports/${student.id}`)).cards.length,4);
  assert.equal((await api(`analysis-runs/${run.id}/assessments`)).artifacts.snapshot.rubric.selectedCompetencies.length,1);
  console.log('PASS persisted session/results after Worker reload, explicit four dimensions, one correction, version preservation and finalization conflict');
  provider.state.correction=false;provider.state.modelStatus=402;
  const billed=await api('analysis-runs','POST',{...range,idempotencyKey:crypto.randomUUID()},202);
  await wait('provider 402 block',async()=>(await db.prepare('SELECT status FROM analysis_runs WHERE id=?').bind(billed.id).first<any>())?.status==='blocked_provider_billing');
  await wait('402 queue quarantine',async()=>Boolean(await db.prepare("SELECT 1 FROM queue_jobs WHERE json_extract(job_json,'$.runId')=? AND status='dead'").bind(billed.id).first()));
  assert.equal((await api(`analysis-runs/${billed.id}`)).errors.some((e:any)=>e.code==='PROVIDER_BILLING_BLOCKED'),true);
  provider.state.modelStatus=0;await api(`analysis-runs/${billed.id}/resume`,'POST',{},202);
  await wait('explicit provider recovery',async()=>(await db.prepare('SELECT status FROM analysis_runs WHERE id=?').bind(billed.id).first<any>())?.status==='awaiting_professor');
  provider.state.modelStatus=429;
  const limited=await api('analysis-runs','POST',{...range,idempotencyKey:crypto.randomUUID()},202);
  await wait('429 distinct from billing',async()=>(await db.prepare('SELECT status FROM analysis_runs WHERE id=?').bind(limited.id).first<any>())?.status==='rate_limited');
  await wait('429 queue retry scheduled',async()=>Boolean(await db.prepare("SELECT 1 FROM queue_jobs WHERE json_extract(job_json,'$.runId')=? AND status='retry'").bind(limited.id).first()));
  assert.equal((await api(`analysis-runs/${limited.id}`)).errors.some((e:any)=>e.code==='PROVIDER_BILLING_BLOCKED'),false);
  provider.state.modelStatus=0;provider.state.now+=10000;
  await wait('429 delayed recovery',async()=>(await db.prepare('SELECT status FROM analysis_runs WHERE id=?').bind(limited.id).first<any>())?.status==='awaiting_professor');
  console.log('PASS actual 402 manual resume and 429 technical retry retain their distinct states');
  provider.state.outage=true;await api(`analysis-runs/${run.id}/assessments`,'GET',undefined,503);provider.state.outage=false;
  provider.state.edited=true;await api(`analysis-runs/${run.id}/reports/${student.id}`,'GET',undefined,409);
  assert.equal((await api(`analysis-runs/${run.id}`)).status,'failed_data');
  await api(`teams/${team.id}/consents/${student.id}`,'PUT',{status:'withdrawn',version:'test',evidenceRef:'synthetic-withdrawal'});
  const calls=provider.state.modelCalls.length;await api('analysis-runs','POST',{...range,idempotencyKey:crypto.randomUUID()},409);
  assert.equal(provider.state.modelCalls.length,calls);
  await api('auth/logout','POST',{});await page.goto(`${origin}/login`);
  assert.equal(await db.prepare('SELECT id FROM professors WHERE email=?').bind(identity.otherEmail).first(),null);
  await page.getByRole('heading',{name:'교수 로그인',exact:true}).waitFor();
  await submit('교수 로그인',{'이메일':identity.otherEmail,'비밀번호':password},'로그인');
  await page.getByRole('alert').filter({hasText:'이메일 또는 비밀번호를 확인해 주세요'}).waitFor();
  await setPassword(identity.otherEmail,true);
  await signIn(identity.otherEmail);
  const registered = (await api('auth/me')).professor;
  assert.equal(registered.email,identity.otherEmail);
  assert.notEqual(registered.id,identity.professor);
  assert.deepEqual(await api('courses'),{courses:[]});
  const ownCourse = await api('courses','POST',{name:'새 계정 전용 수업'},201);
  assert.equal((await api('slack/connection')).status,'not_connected');
  oauthCode='synthetic-other-code';
  await openWorkspace('수업 관리');
  await connectWorkspace('두 번째 합성 워크스페이스');
  assert.equal((await api('slack/connection')).workspace.slackTeamId,identity.otherSlackTeam);
  assert.deepEqual((await api('courses')).courses.map((row:{id:string})=>row.id),[ownCourse.id]);
  console.log('PASS email-verified self-signup and separate sign-in -> private course and Slack connection');
  await api(`analysis-runs/${run.id}/assessments`,'GET',undefined,404);await api(`analysis-runs/${run.id}/reports/${student.id}`,'GET',undefined,404);
  await api(`analysis-runs/${run.id}/finalize`,'POST',finalRequest,404);
  const cookie=(await context.cookies()).map(c=>`${c.name}=${c.value}`).join('; ');
  assert.equal((await fetch(`${origin}/v1/analysis-runs`,{method:'POST',headers:{Origin:'https://foreign.invalid',Cookie:cookie,'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(`${origin}/v1/slack/events`,{method:'POST',headers:{'Content-Type':'application/json','X-Slack-Request-Timestamp':String(provider.state.now/1000),'X-Slack-Signature':'v0='+'0'.repeat(64)},body:'{}'})).status,401);
  console.log('PASS distinct real professor sessions, foreign resource IDs/CSRF/signature rejection');
  for(const table of ['message_refs','analysis_sources','analysis_stage_results','analysis_outputs','analysis_calls','queue_jobs','job_failures','audit_events','professor_finalizations']){
   const dump=JSON.stringify((await db.prepare(`SELECT * FROM ${table}`).all()).results);assert.equal(dump.includes(provider.text),false,`raw source in ${table}`);assert.equal(dump.includes('data:image/'),false);assert.equal(dump.includes(bindings.OPENROUTER_API_KEY),false);
  }
  assert.deepEqual((await db.prepare('PRAGMA foreign_key_check').all()).results,[]);
  console.log('PASS Slack outage != deletion, finalized source invalidation, withdrawal blocks later model transmission, no raw/secret persistence');
  assert.deepEqual(errors,[]);
 }catch(error){console.error('Synthetic browser failure at',page.url());console.error((await page.locator('[role=alert]').allTextContents()).join(' | '));
  console.error(JSON.stringify({jobs:(await db.prepare('SELECT job_key,status,error_code,dispatches,attempts,dispatch_at,available_at FROM queue_jobs').all()).results,deliveries:(await db.prepare('SELECT COUNT(*) AS n FROM e2e_deliveries').all()).results,coverage:(await db.prepare('SELECT status,reason FROM collection_coverage').all()).results,egress:provider.state.unexpected,now:provider.state.now}));throw error;}
 finally{await context.close();}
}
