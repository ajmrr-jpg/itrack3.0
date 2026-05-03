/* ══════════ STATE ══════════ */
let STATE={user:null,currentClass:null,currentEvent:null,calYear:new Date().getFullYear(),calMonth:new Date().getMonth(),sortMode:'latest',pendingAttMode:'full'};
let FINE_SETTINGS={am_in:25,am_out:25,pm_in:25,pm_out:25};
let REF_FORMAT={min:10,max:12};
let PAYMENT_CHANNEL={label:'GCash',name:'',number:'',instr:'',qrDataUrl:''};
let ATT_MODE='full';

// In-memory cache (populated from Supabase)
let CLASSES=[];
let MEMBERS=[];
let PENDING_MEMBERS=[];
let EVENTS_DATA={};   // { classId: [event,...] }
let ATTENDANCE={};    // { eventId: { userId: {am_in,am_out,pm_in,pm_out} } }
let FINES_DATA={};    // { userId: [fine,...] }

let attSheetData=[],selectedFineId=null,selectedScreenshotFile=null,qrImageFile=null,csvRows=[];
let activeProfileMemberId=null,payMode='all',payFineData=null;
let NOTIFS=[];

const FAQS=[
  {q:'How do I create a class?',a:'Tap the ＋ button at the bottom of the screen and select "Create Class". Fill in the class name and settings, then share the generated invite link or code with your members.'},
  {q:'How do I join a class?',a:'Tap the ＋ button and select "Join Class". Enter the class code given to you by the admin. If approval is required, your request will appear in the admin\'s Pending Members list.'},
  {q:'How does attendance work?',a:'Admin opens an event, goes to Attendance, and marks each member as Present or Absent per slot. Save when done. Fines are automatically calculated based on absent slots.'},
  {q:'What are attendance modes?',a:'Full Mode tracks 4 slots: AM In, AM Out, PM In, PM Out. Simple Mode tracks 2 slots: AM In and PM Out only. Fines are calculated only for the active slots.'},
  {q:'How do I pay a fine?',a:'Go to your class → Fines tab. Find the fine and tap "Pay". Choose to pay all at once or select individual slots. Upload your payment screenshot and reference number. The admin will verify and mark it as Paid.'},
  {q:'How does admin verify payments?',a:'Go to Class Settings → Pending Payments. Review the screenshot and reference number, then Approve or Reject each submission.'},
  {q:'Can I promote a member to admin?',a:'Yes, but only the class creator can promote members to admin. Go to Members, tap a member, and use the Promote button.'},
  {q:'How do I pin a class?',a:'On the Classes page, tap the 📌 icon on any class card to pin it.'},
  {q:'How do I export attendance?',a:'In the Attendance screen, tap CSV or Excel to download the current attendance sheet.'},
  {q:'Can I import students in bulk?',a:'Yes! In the Members tab, tap "Import CSV". Your CSV must have columns: name, student_id, email.'},
];

/* ══════════ NAV ══════════ */
function goTo(id){document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));document.getElementById(id).classList.add('active');}
function goBack(id){goTo(id);}
function switchPage(p){
  document.querySelectorAll('.page').forEach(x=>x.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('p-'+p)?.classList.add('active');
  document.getElementById('nav-'+p)?.classList.add('active');
  closeFab();
}

/* ══════════ AUTH ══════════ */
async function doLogin(){
  const email=document.getElementById('login-email').value.trim();
  const pass=document.getElementById('login-pass').value;
  const errorEl=document.getElementById('login-error');
  if(!email||!pass){errorEl.style.display='block';errorEl.textContent='Enter email and password.';return;}
  errorEl.style.display='none';

  const {data,error}=await db.auth.signInWithPassword({email,password:pass});
  if(error){
    errorEl.style.display='block';
    errorEl.textContent='Invalid email or password.';
    return;
  }
  if(data.user){
    const fullName=data.user.user_metadata?.full_name||email.split('@')[0]||'User';
    const initials=fullName.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
    STATE.user={id:data.user.id,name:fullName,email:data.user.email,initials,verified:!!data.user.email_confirmed_at};
    await initApp();
    goTo('s-app');
    showToast(`Welcome back, ${fullName}!`,'success');
  }
}

async function doSignup(){
  const name=document.getElementById('su-name').value.trim();
  const email=document.getElementById('su-email').value.trim();
  const pass=document.getElementById('su-pass').value;
  if(!name||!email||!pass){showToast('Fill in all fields','error');return;}
  if(pass.length<8){showToast('Password must be at least 8 characters','error');return;}

  const {data,error}=await db.auth.signUp({email,password:pass,options:{data:{full_name:name}}});
  if(error){showToast(`Sign up failed: ${error.message}`,'error');return;}
  if(data.user){
    const initials=name.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
    STATE.user={id:data.user.id,name,email:data.user.email,initials,verified:false};
    // Try auto-signin
    const {data:si}=await db.auth.signInWithPassword({email,password:pass});
    if(si?.user){
      document.getElementById('su-name').value='';
      document.getElementById('su-email').value='';
      document.getElementById('su-pass').value='';
      await initApp();
      goTo('s-app');
      showToast(`Welcome, ${name}! Check your email to verify.`,'success');
    }
  }
}

async function doLogout(){
  await db.auth.signOut();
  STATE.user=null;
  CLASSES=[];MEMBERS=[];EVENTS_DATA={};ATTENDANCE={};FINES_DATA={};
  goTo('s-welcome');
  showToast('Logged out','info');
}

function socialLogin(provider){
  const pn=provider==='google'?'Google':'Facebook';
  showToast(`Signing in with ${pn}…`,'info');
  const redirectUrl=window.location.origin+window.location.pathname;
  db.auth.signInWithOAuth({provider:provider.toLowerCase(),options:{redirectTo:redirectUrl}})
    .then(({error})=>{if(error)showToast(`${pn} error: ${error.message}`,'error');});
}

// Handle OAuth redirect & session restore on page load
window.addEventListener('load',async()=>{
  // Auth state listener
  db.auth.onAuthStateChange(async(event,session)=>{
    if(event==='SIGNED_IN'&&session){
      const user=session.user;
      const fullName=user.user_metadata?.full_name||user.user_metadata?.name||user.email?.split('@')[0]||'User';
      const initials=fullName.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
      STATE.user={id:user.id,name:fullName,email:user.email,initials,provider:user.app_metadata?.provider||'email',verified:!!user.email_confirmed_at};
      await initApp();
      goTo('s-app');
    } else if(event==='SIGNED_OUT'){
      STATE.user=null;
      goTo('s-welcome');
    }
  });
});

function showEmailVerificationModal(){
  if(STATE.user?.email)document.getElementById('verify-email-display').textContent=STATE.user.email;
  openModal('m-verify-email');
}
async function resendVerificationEmail(){
  if(STATE.user?.email){
    const {error}=await db.auth.resend({type:'signup',email:STATE.user.email});
    error?showToast('Failed to resend','error'):showToast('Verification email sent!','success');
  }
}

function togglePw(id,btn){
  const inp=document.getElementById(id);
  inp.type=inp.type==='password'?'text':'password';
  const svg=btn.querySelector('svg');
  svg.innerHTML=inp.type==='text'
    ?'<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>'
    :'<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
}

/* ══════════ INIT APP ══════════ */
async function initApp(){
  const u=STATE.user;
  const topAvatar=document.getElementById('top-avatar');
  const profileInitials=document.getElementById('profile-initials');
  if(!topAvatar||!profileInitials)return;
  topAvatar.textContent=u.initials;
  profileInitials.textContent=u.initials;
  if(u.avatar){
    topAvatar.style.background=`url(${u.avatar}) center/cover`;
    topAvatar.textContent='';
    profileInitials.style.background=`url(${u.avatar}) center/cover`;
    profileInitials.textContent='';
  }
  document.getElementById('profile-name-disp').textContent=u.name;
  document.getElementById('profile-email-disp').textContent=u.email;
  loadFineSettings();
  loadPaymentChannel();
  loadNotifSettings();
  renderFAQ();
  await loadMyClasses();
  renderClasses();
  renderNotifications();
}

/* ══════════ LOAD CLASSES FROM SUPABASE ══════════ */
async function loadMyClasses(){
  const {data,error}=await db
    .from('class_members')
    .select(`role, status, class_id`)
    .eq('user_id',STATE.user.id)
    .eq('status','approved');
  if(error){console.error('loadMyClasses error:',error);return;}

  // Fetch the actual class details separately to avoid RLS recursion
  const classIds = data.map(row => row.class_id);
  const {data: classesData} = await db
    .from('classes')
    .select('*')
    .in('id', classIds);
  
  const classesMap = {};
  (classesData || []).forEach(c => { classesMap[c.id] = c; });

  CLASSES=(data||[]).map(row=>{
    const c=classesMap[row.class_id];
    const isAdmin=row.role==='admin';
    return {
      id:c.id,
      name:c.name,
      iconClass:c.icon_class||'gold',
      role:row.role,
      isCreator:c.created_by===STATE.user.id,
      members:0, // will be counted separately or shown from DB
      desc:c.description||'',
      pinned:false,
      createdAt:new Date(c.created_at).getTime(),
      code:c.join_code||'—',
      joinRequireApproval:c.require_approval||false,
      attMode:c.attendance_type==='Simple'?'simple':'full',
      autoSaveAtt:false,
      fineAmount:c.fine_amount||50,
      paymentDetails:c.payment_details||null,
      include_admin_in_attendance:c.include_admin_in_attendance??true,
    };
  });

  // Count members for each class
  for(const cls of CLASSES){
    const {count}=await db
      .from('class_members')
      .select('*',{count:'exact',head:true})
      .eq('class_id',cls.id)
      .eq('status','approved');
    cls.members=count||0;
  }
}

/* ══════════ FAB ══════════ */
let fabOpen=false;
function toggleFab(){fabOpen=!fabOpen;document.getElementById('fab-overlay').classList.toggle('open',fabOpen);document.getElementById('fab-actions').classList.toggle('open',fabOpen);document.getElementById('fab-btn').classList.toggle('open',fabOpen);}
function closeFab(){fabOpen=false;document.getElementById('fab-overlay').classList.remove('open');document.getElementById('fab-actions').classList.remove('open');document.getElementById('fab-btn').classList.remove('open');}

/* ══════════ SORT & PIN ══════════ */
let sortMode='latest';
function setSortMode(mode){
  sortMode=mode;
  document.querySelectorAll('.sort-menu-item').forEach(c=>c.classList.remove('active'));
  document.querySelector(`[data-mode="${mode}"]`)?.classList.add('active');
  renderClasses();
}
function toggleSortMenu(){
  const menu=document.getElementById('sort-menu');
  menu.classList.toggle('open');
  if(menu.classList.contains('open'))document.querySelector(`[data-mode="${sortMode}"]`)?.classList.add('active');
}
function togglePin(e,classId){
  e.stopPropagation();
  const cls=CLASSES.find(c=>c.id===classId);
  if(cls){cls.pinned=!cls.pinned;renderClasses();showToast(cls.pinned?'Class pinned!':'Class unpinned','info');}
}
function getSortedClasses(arr){
  let sorted=[...arr];
  const pinned=sorted.filter(c=>c.pinned);
  const unpinned=sorted.filter(c=>!c.pinned);
  if(sortMode==='alpha'){pinned.sort((a,b)=>a.name.localeCompare(b.name));unpinned.sort((a,b)=>a.name.localeCompare(b.name));}
  else{pinned.sort((a,b)=>b.createdAt-a.createdAt);unpinned.sort((a,b)=>b.createdAt-a.createdAt);}
  return [...pinned,...unpinned];
}
function toggleMemberSortMenu(){
  const menu=document.getElementById('member-sort-menu');
  if(menu)menu.classList.toggle('open');
}
function setMemberSort(mode){
  currentMemberSort=mode;
  document.querySelectorAll('[id="member-sort-menu"] .sort-menu-item').forEach(c=>c.classList.remove('active'));
  document.querySelector(`[id="member-sort-menu"] [data-mode="${mode}"]`)?.classList.add('active');
  renderMembers();
}

/* ══════════ CLASSES ══════════ */
const CLASS_ICONS={
  gold:'<svg viewBox="0 0 24 24" fill="none" stroke="#07111f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
  blue:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  purple:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
  gray:'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>',
};

function renderClasses(filter){
  const f=(filter!==undefined?filter:(document.getElementById('class-search')?.value||'')).toLowerCase();
  const created=getSortedClasses(CLASSES.filter(c=>c.role==='admin'&&c.name.toLowerCase().includes(f)));
  const joined=getSortedClasses(CLASSES.filter(c=>c.role==='member'&&c.name.toLowerCase().includes(f)));
  const PREVIEW=3;
  document.getElementById('created-classes').innerHTML=created.length
    ?created.slice(0,PREVIEW).map(c=>classCardHTML(c)).join('')+(created.length>PREVIEW?`<div style="text-align:center;padding:8px 0;font-size:12px;color:var(--text3)">+${created.length-PREVIEW} more — tap See all</div>`:'')
    :'<div class="empty-card"><div class="empty-icon">—</div>No created classes yet</div>';
  document.getElementById('joined-classes').innerHTML=joined.length
    ?joined.slice(0,PREVIEW).map(c=>classCardHTML(c)).join('')+(joined.length>PREVIEW?`<div style="text-align:center;padding:8px 0;font-size:12px;color:var(--text3)">+${joined.length-PREVIEW} more — tap See all</div>`:'')
    :'<div class="empty-card"><div class="empty-icon">—</div>No joined classes yet</div>';
}

function classCardHTML(c){
  const isAdmin=c.role==='admin';
  const starIcon=c.pinned?'<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>';
  return `<div class="class-card ${c.pinned?'pinned':''}" onclick="openClass('${c.id}')">
    <div class="class-icon ${c.iconClass}">${CLASS_ICONS[c.iconClass]||''}</div>
    <div class="class-info"><div class="class-name">${c.name}</div><div class="class-meta">${isAdmin?'Admin':'Member'} · ${c.members} members</div></div>
    <div class="class-card-actions">
      <button class="star-btn ${c.pinned?'pinned':''}" onclick="togglePin(event,'${c.id}')" title="${c.pinned?'Unpin':'Pin'}" style="width:20px;height:20px;font-size:16px">${starIcon}</button>
    </div>
  </div>`;
}

function openSeeAll(type){
  const isCreated=type==='created';
  const list=CLASSES.filter(c=>isCreated?c.role==='admin':c.role==='member');
  document.getElementById('see-all-title').textContent=isCreated?'Created Classes':'Joined Classes';
  document.getElementById('see-all-sub').textContent=list.length+' class'+(list.length!==1?'es':'');
  document.getElementById('see-all-list').innerHTML=getSortedClasses(list).map(c=>`
    <div class="class-card" style="margin:0 0 10px" onclick="closeModal('m-see-all');openClass('${c.id}')">
      <div class="class-icon ${c.iconClass}">${CLASS_ICONS[c.iconClass]||''}</div>
      <div class="class-info"><div class="class-name">${c.name}</div><div class="class-meta">${c.role==='admin'?'Admin':'Member'} · ${c.members} members</div></div>
    </div>`).join('');
  openModal('m-see-all');
}

async function openClass(id){
  const cls=CLASSES.find(c=>c.id===id);if(!cls)return;
  STATE.currentClass=cls;
  ATT_MODE=cls.attMode||'full';
  const isAdmin=cls.role==='admin';
  const isCreator=cls.isCreator;
  document.getElementById('cv-class-name').textContent=cls.name;
  document.getElementById('cv-class-role').textContent=isCreator?'Creator':isAdmin?'Admin':'Member';
  document.getElementById('cv-class-role').className='class-topbar-role'+(isCreator?' creator':'');
  document.getElementById('cs-name-disp').textContent=cls.name;
  document.getElementById('cs-members-disp').textContent=cls.members+' members';
  document.getElementById('cs-att-mode-disp').textContent=(ATT_MODE==='simple'?'Simple':'Full')+' ›';
  document.getElementById('cs-invite-link').textContent=`https://itrack.app/join/${cls.code||'—'}`;
  document.getElementById('cs-join-code').textContent=cls.code||'—';
  const tabs=document.getElementById('cv-tabs');
  if(isAdmin){
    tabs.innerHTML=`
      <button class="class-tab active" onclick="switchClassTab('dashboard',this)">Dashboard</button>
      <button class="class-tab" onclick="switchClassTab('members',this)">Members</button>
      <button class="class-tab" onclick="switchClassTab('events',this)">Events</button>
      <button class="class-tab" onclick="switchClassTab('class-settings',this)">Settings</button>`;
  } else {
    tabs.innerHTML=`
      <button class="class-tab active" onclick="switchClassTab('my-dash',this)">Dashboard</button>
      <button class="class-tab" onclick="switchClassTab('announcements',this)">Announce</button>
      <button class="class-tab" onclick="switchClassTab('my-att',this)">Attendance</button>
      <button class="class-tab" onclick="switchClassTab('my-fines',this)">Fines</button>`;
  }
  goTo('s-class');
  // Load data from Supabase
  await Promise.all([
    loadClassMembers(id),
    loadClassEvents(id),
  ]);
  if(!isAdmin){await loadMyAttData();}
  switchClassTab(isAdmin?'dashboard':'my-dash',tabs.querySelector('.class-tab'));
  renderMembers();renderEvents();renderCalendar();updateAdminOverview();renderFineSettingsFields();updateClassSettingsUI();
  if(!isAdmin){renderMemberDash();renderMyAttendance();renderMyFines();}
}

async function loadClassMembers(classId){
  const {data,error}=await db
    .from('class_members')
    .select(`role, status, users(id, name, avatar_url)`)
    .eq('class_id',classId);
  if(error){console.error('loadClassMembers:',error);return;}

  MEMBERS=[];
  PENDING_MEMBERS=[];
  (data||[]).forEach(row=>{
    const u=row.users;
    if(!u)return;
    const name=u.name||'Unknown';
    const initials=name.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
    const obj={id:u.id,name,initials,sid:'',email:'',role:row.role,status:row.status==='approved'?'active':'suspended',fines:0,avatar_url:u.avatar_url};
    if(row.status==='approved'||row.status==='active'){
      // Mark the class creator
      if(STATE.currentClass?.isCreator&&u.id===STATE.user.id) obj.role='creator';
      MEMBERS.push(obj);
    } else if(row.status==='pending'){
      PENDING_MEMBERS.push({id:u.id,name,initials,sid:'',email:'',requestedAt:''});
    }
  });
}

async function loadClassEvents(classId){
  const {data,error}=await db
    .from('events')
    .select('*')
    .eq('class_id',classId)
    .order('event_date',{ascending:false});
  if(error){console.error('loadClassEvents:',error);return;}

  EVENTS_DATA[classId]=(data||[]).map(ev=>({
    id:ev.id,
    name:ev.name,
    date:ev.event_date,
    desc:ev.description||''
  }));

  // Load attendance + fines for all events
  ATTENDANCE={};
  FINES_DATA={};
  for(const ev of (data||[])){
    await loadEventAttendance(ev.id);
    await loadEventFines(ev.id);
  }
}

async function loadEventAttendance(eventId){
  const {data,error}=await db
    .from('attendance_records')
    .select('*')
    .eq('event_id',eventId);
  if(error){console.error('loadEventAttendance:',error);return;}

  ATTENDANCE[eventId]={};
  (data||[]).forEach(rec=>{
    const toStatus=(ts)=>ts?'present':'absent';
    ATTENDANCE[eventId][rec.user_id]={
      am_in:toStatus(rec.am_in),
      am_out:toStatus(rec.am_out),
      pm_in:toStatus(rec.pm_in),
      pm_out:toStatus(rec.pm_out),
    };
  });
}

async function loadEventFines(eventId){
  const {data,error}=await db
    .from('fines')
    .select('*, users(id, name)')
    .eq('event_id',eventId);
  if(error){console.error('loadEventFines:',error);return;}

  (data||[]).forEach(f=>{
    const uid=f.user_id;
    if(!FINES_DATA[uid])FINES_DATA[uid]=[];
    // find event name
    const evArr=EVENTS_DATA[STATE.currentClass?.id]||[];
    const ev=evArr.find(e=>e.id===eventId);
    FINES_DATA[uid].push({
      id:f.id,
      eventId:eventId,
      eventName:ev?.name||'Event',
      date:ev?.date||'',
      amount:f.amount,
      status:f.status,
      reference:f.reference_number||'',
      slots:f.slot_tags||[],
      screenshotUrl:f.screenshot_url||''
    });
  });
}

async function loadMyAttData(){
  // Already loaded from loadEventAttendance/loadEventFines above
}

function switchClassTab(tab,el){
  document.querySelectorAll('.class-page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.class-tab').forEach(t=>t.classList.remove('active'));
  document.getElementById('cp-'+tab)?.classList.add('active');
  el?.classList.add('active');
}

/* ══════════ MEMBERS ══════════ */
const MEMBERS_PER_PAGE=20;
let memberPageIdx=0;
let currentMemberSort='latest';
function renderMembers(){
  const filter=(document.getElementById('member-search')?.value||'').toLowerCase();
  const isAdmin=STATE.currentClass?.role==='admin';
  memberPageIdx=0;
  let sorted=[...MEMBERS].sort((a,b)=>{
    const rank={creator:0,admin:1,member:2,suspended:3};
    return (rank[a.role]||2)-(rank[b.role]||2);
  });
  if(currentMemberSort==='alpha'){sorted.sort((a,b)=>a.name.localeCompare(b.name));}
  const filtered=sorted.filter(m=>m.name.toLowerCase().includes(filter)||(m.sid||'').includes(filter));
  const start=memberPageIdx*MEMBERS_PER_PAGE;
  const page=filtered.slice(start,start+MEMBERS_PER_PAGE);
  const html=page.length?`<div class="member-list-card">${page.map(m=>{
    const unpaid=(FINES_DATA[m.id]||[]).filter(f=>f.status==='unpaid').reduce((s,f)=>s+f.amount,0);
    const suspended=m.status==='suspended';
    const isAdminMember=m.role==='admin'||m.role==='creator';
    let roleTag='';
    if(m.role==='creator')roleTag='<span class="pill pill-purple" style="font-size:9px">Creator</span>';
    else if(m.role==='admin')roleTag='<span class="pill pill-gold" style="font-size:9px">Admin</span>';
    return `<div class="member-item" onclick="${isAdmin?`openStudentProfile('${m.id}')`:''}" >
      <div class="member-avatar ${isAdminMember?'admin-av':''}" style="${suspended?'opacity:.5':''}">${m.initials}</div>
      <div class="member-info"><div class="member-name">${m.name} ${roleTag}</div><div class="member-role-tag">${m.sid||'—'} · ${m.email||'—'}</div></div>
      <div class="member-actions">
        ${suspended?'<span class="pill pill-red">Suspended</span>':unpaid>0?`<span class="pill pill-red">₱${unpaid}</span>`:'<span class="pill pill-green">Clear</span>'}
      </div>
    </div>`;
  }).join('')}</div>`:`<div class="empty-card"><div class="empty-icon">—</div>No members found</div>`;
  document.getElementById('cv-members-list').innerHTML=html;
  const pagination=document.getElementById('members-pagination');
  if(pagination){
    const totalPages=Math.ceil(filtered.length/MEMBERS_PER_PAGE);
    if(totalPages>1){
      pagination.innerHTML=`<div style="text-align:center;padding:12px;display:flex;justify-content:center;gap:8px;flex-wrap:wrap">${Array.from({length:totalPages},(_,i)=>`<button class="btn btn-sm ${i===memberPageIdx?'btn-gold':'btn-ghost'}" style="border-radius:20px;padding:6px 14px;font-size:11px" onclick="memberPageIdx=${i};renderMembers()">${i+1}</button>`).join('')}</div>`;
      pagination.style.display='block';
    } else {pagination.style.display='none';}
  }
  const pendingBtn=document.getElementById('pending-requests-btn');
  const pendingCount=document.getElementById('pending-count');
  if(isAdmin){
    if(PENDING_MEMBERS.length>0){
      if(pendingBtn)pendingBtn.style.display='inline-flex';
      if(pendingCount){pendingCount.textContent=PENDING_MEMBERS.length;pendingCount.style.display='inline-flex';}
    } else {
      if(pendingBtn)pendingBtn.style.display='none';
      if(pendingCount)pendingCount.style.display='none';
    }
  }
}

function openPendingModal(){
  const modalContent=document.getElementById('pending-modal-list');
  if(!PENDING_MEMBERS.length)return;
  modalContent.innerHTML=`<div class="member-list-card">${PENDING_MEMBERS.map(m=>`
    <div class="pending-member-item">
      <div class="member-avatar" style="background:linear-gradient(135deg,var(--blue),#2563eb)">${m.initials}</div>
      <div class="member-info"><div class="member-name">${m.name}</div><div class="member-role-tag">${m.sid} · Requested ${m.requestedAt}</div></div>
      <div class="member-actions" style="gap:6px">
        <button class="btn btn-success btn-sm" onclick="approvePendingMember('${m.id}')">✓</button>
        <button class="btn btn-danger btn-sm" onclick="rejectPendingMember('${m.id}')">✕</button>
      </div>
    </div>`).join('')}</div>`;
  openModal('m-pending-requests');
}

async function approvePendingMember(id){
  const {error}=await db
    .from('class_members')
    .update({status:'approved'})
    .eq('class_id',STATE.currentClass.id)
    .eq('user_id',id);
  if(error){showToast('Failed to approve','error');return;}
  const idx=PENDING_MEMBERS.findIndex(m=>m.id===id);
  if(idx!==-1){
    const m=PENDING_MEMBERS.splice(idx,1)[0];
    MEMBERS.push({...m,role:'member',status:'active',fines:0});
    if(STATE.currentClass)STATE.currentClass.members++;
  }
  renderMembers();updateAdminOverview();showToast('Member approved!','success');
  setTimeout(()=>openPendingModal(),300);
}

async function rejectPendingMember(id){
  const {error}=await db
    .from('class_members')
    .update({status:'rejected'})
    .eq('class_id',STATE.currentClass.id)
    .eq('user_id',id);
  if(error){showToast('Failed to reject','error');return;}
  const idx=PENDING_MEMBERS.findIndex(m=>m.id===id);
  if(idx!==-1){const m=PENDING_MEMBERS.splice(idx,1)[0];showToast(`${m.name}'s request rejected.`,'info');}
  renderMembers();
  setTimeout(()=>openPendingModal(),300);
}

/* ══════════ EVENTS ══════════ */
function renderEvents(){
  const cls=STATE.currentClass;if(!cls)return;
  const filter=(document.getElementById('event-search')?.value||'').toLowerCase();
  const events=(EVENTS_DATA[cls.id]||[]).filter(e=>e.name.toLowerCase().includes(filter));
  const isAdmin=cls.role==='admin';
  document.getElementById('cv-events-list').innerHTML=events.length
    ?events.map(ev=>{
      const att=ATTENDANCE[ev.id]||{};
      const records=Object.keys(att).length;
      const totalFines=computeEventTotalFines(ev.id,ATT_MODE);
      return `<div class="event-card">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">
          <div style="flex:1;min-width:0">
            <div class="event-card-name">${ev.name}</div>
            <div class="event-card-date"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${formatDate(ev.date)}</div>
          </div>
          ${isAdmin?`<div style="display:flex;gap:8px;flex-shrink:0"><button class="btn btn-ghost btn-sm" onclick="openEditEvent('${ev.id}')">Edit</button><button class="btn btn-ghost btn-sm" onclick="openAttendance('${ev.id}')">Attendance</button></div>`:''}</div>
      </div>`;
    }).join('')
    :'<div class="empty-card"><div class="empty-icon">—</div><div>No events yet</div><button class="btn btn-sm btn-gold" style="margin-top:12px;border-radius:20px" onclick="openModal(\'m-add-event\'); document.getElementById(\'new-event-name\').focus()">+ Add Event</button></div>';
  document.getElementById('add-event-btn').style.display=isAdmin?'':'none';
}

function getActiveSlots(mode){return mode==='simple'?['am_in','pm_out']:['am_in','am_out','pm_in','pm_out'];}
function getSlotLabel(slot){const m={am_in:'AM In',am_out:'AM Out',pm_in:'PM In',pm_out:'PM Out'};return m[slot]||slot;}
function computeEventTotalFines(evId,mode){
  const slots=getActiveSlots(mode||ATT_MODE);
  const att=ATTENDANCE[evId]||{};let total=0;
  Object.values(att).forEach(r=>{slots.forEach(s=>{if(r[s]==='absent')total+=FINE_SETTINGS[s.replace('-','_')]||25;});});
  return total;
}
function calcFine(slots_obj,mode){
  const activeSlots=getActiveSlots(mode||ATT_MODE);
  return activeSlots.reduce((s,slot)=>s+(slots_obj[slot]==='absent'?(FINE_SETTINGS[slot]||25):0),0);
}

async function addEvent(){
  const name=document.getElementById('new-event-name').value.trim();
  const date=document.getElementById('new-event-date').value;
  if(!name){showToast('Enter event name','error');return;}
  if(!date){showToast('Select a date','error');return;}
  const cls=STATE.currentClass;
  const desc=document.getElementById('new-event-desc').value.trim();

  const {data,error}=await db
    .from('events')
    .insert({class_id:cls.id,name,description:desc,event_date:date})
    .select()
    .single();
  if(error){showToast('Failed to add event: '+error.message,'error');return;}

  if(!EVENTS_DATA[cls.id])EVENTS_DATA[cls.id]=[];
  EVENTS_DATA[cls.id].unshift({id:data.id,name,date,desc});
  closeModal('m-add-event');
  ['new-event-name','new-event-date','new-event-desc'].forEach(i=>document.getElementById(i).value='');
  renderEvents();renderCalendar();showToast('Event added!','success');
}

async function openEditEvent(evId){
  const cls=STATE.currentClass;
  const event=(EVENTS_DATA[cls.id]||[]).find(e=>e.id===evId);
  if(!event){showToast('Event not found','error');return;}
  document.getElementById('edit-event-name').value=event.name;
  document.getElementById('edit-event-date').value=event.date;
  document.getElementById('edit-event-desc').value=event.desc||'';
  STATE.editingEventId=evId;
  openModal('m-edit-event');
}

async function saveEditEvent(){
  const name=document.getElementById('edit-event-name').value.trim();
  const date=document.getElementById('edit-event-date').value;
  if(!name){showToast('Enter event name','error');return;}
  if(!date){showToast('Select a date','error');return;}
  const cls=STATE.currentClass;
  const evId=STATE.editingEventId;
  const desc=document.getElementById('edit-event-desc').value.trim();

  const {error}=await db
    .from('events')
    .update({name,event_date:date,description:desc})
    .eq('id',evId);
  if(error){showToast('Failed to update event','error');return;}

  const event=(EVENTS_DATA[cls.id]||[]).find(e=>e.id===evId);
  if(event){event.name=name;event.date=date;event.desc=desc;}
  closeModal('m-edit-event');
  renderEvents();renderCalendar();showToast('Event updated!','success');
}

async function addMember(){
  const name=document.getElementById('am-name').value.trim();
  const sid=document.getElementById('am-id').value.trim();
  const email=document.getElementById('am-email').value.trim();
  if(!name||!sid){showToast('Name and Student ID required','error');return;}
  // Note: adding a member by name/sid/email manually — 
  // In a real app this would require the user to sign up first.
  // For now we show a guide message.
  showToast('Share the class code so members can join via the app.','info');
  closeModal('m-add-member');
}

/* ══════════ ATTENDANCE MODE ══════════ */
function selectAttMode(mode){
  STATE.pendingAttMode=mode;
  document.getElementById('att-mode-full').classList.toggle('selected',mode==='full');
  document.getElementById('att-mode-simple').classList.toggle('selected',mode==='simple');
}
async function saveAttMode(){
  ATT_MODE=STATE.pendingAttMode;
  if(STATE.currentClass){
    STATE.currentClass.attMode=ATT_MODE;
    const attType=ATT_MODE==='simple'?'Simple':'AM/PM In/Out';
    await db.from('classes').update({attendance_type:attType}).eq('id',STATE.currentClass.id);
  }
  document.getElementById('cs-att-mode-disp').textContent=(ATT_MODE==='simple'?'Simple':'Full')+' ›';
  renderFineSettingsFields();
  closeModal('m-att-mode');showToast('Attendance mode updated!','success');
}
function openAttModeModal(){
  STATE.pendingAttMode=ATT_MODE;
  document.getElementById('att-mode-full').classList.toggle('selected',ATT_MODE==='full');
  document.getElementById('att-mode-simple').classList.toggle('selected',ATT_MODE==='simple');
  openModal('m-att-mode');
}

/* ══════════ ATTENDANCE SHEET ══════════ */
function openAttendance(evId){
  const cls=STATE.currentClass;
  const ev=(EVENTS_DATA[cls.id]||[]).find(e=>e.id===evId);
  if(!ev)return;
  STATE.currentEvent=ev;
  document.getElementById('att-event-name').textContent=ev.name;
  document.getElementById('att-event-sub').innerHTML=`<svg viewBox="0 0 24 24" style="width:13px;height:13px;stroke:currentColor;fill:none;stroke-width:2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> ${formatDate(ev.date)}`;
  buildAttHeaders();buildAttSheet();goTo('s-attendance');
}

function buildAttHeaders(){
  const slots=getActiveSlots(ATT_MODE);
  const slotLabels=slots.map(getSlotLabel);
  document.querySelector('#att-thead tr').innerHTML=`
    <th style="text-align:left">Name</th>
    ${slotLabels.map(l=>`<th>${l}</th>`).join('')}
    <th>Fine</th><th>Actions</th>`;
}

function buildAttSheet(){
  const ev=STATE.currentEvent;
  const existing=ATTENDANCE[ev.id]||{};
  const includeAdmin=document.getElementById('cs-admin-att-toggle')?.checked||false;
  attSheetData=MEMBERS.filter(m=>{
    if(m.status==='suspended')return false;
    if(m.role==='creator'||m.role==='admin'){return includeAdmin;}
    return true;
  }).map(m=>{
    const r=existing[m.id]||{};
    const slots={};
    getActiveSlots(ATT_MODE).forEach(s=>{slots[s]=r[s]||'present';});
    return {memberId:m.id,name:m.name,sid:m.sid,slots};
  });
  renderAttSheet();
}

const CHECK_SVG='<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';
const X_SVG='<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

function renderAttSheet(){
  updateAttSummary();
  const search=(document.getElementById('att-search')?.value||'').toLowerCase();
  const filter=document.getElementById('att-filter')?.value||'all';
  const tbody=document.getElementById('att-sheet-body');
  const slots=getActiveSlots(ATT_MODE);
  const rows=attSheetData.filter(r=>{
    const matchSearch=r.name.toLowerCase().includes(search)||(r.sid||'').includes(search);
    const anyAbsent=slots.some(s=>r.slots[s]==='absent');
    const matchFilter=filter==='all'||(filter==='present'&&!anyAbsent)||(filter==='absent'&&anyAbsent);
    return matchSearch&&matchFilter;
  });
  tbody.innerHTML=rows.map(r=>{
    const idx=attSheetData.indexOf(r);
    const fine=calcFine(r.slots,ATT_MODE);
    const anyAbsent=slots.some(s=>r.slots[s]==='absent');
    return `<tr id="att-row-${idx}" class="${anyAbsent?'has-absent':''}">
      <td><div style="font-size:13px;font-weight:700">${r.name}</div><div style="font-size:10px;font-family:var(--mono);color:var(--text3)">${r.sid||'—'}</div></td>
      ${slots.map(slot=>`<td><button class="slot-toggle ${r.slots[slot]}" onclick="toggleSlot(${idx},'${slot}',this)">${r.slots[slot]==='present'?CHECK_SVG:X_SVG}</button></td>`).join('')}
      <td><span class="row-fine ${fine>0?'has-fine':'no-fine'}" id="row-fine-${idx}">${fine>0?'₱'+fine:'—'}</span></td>
      <td><button class="btn btn-success btn-sm" onclick="markRowAll(${idx},'present')">All</button><button class="btn btn-danger btn-sm" onclick="markRowAll(${idx},'absent')" style="margin-left:2px">None</button></td>
    </tr>`;
  }).join('');
  if(!rows.length)tbody.innerHTML=`<tr><td colspan="10" style="text-align:center;padding:30px;color:var(--text3)">No members found</td></tr>`;
}

function toggleSlot(idx,slot,btn){
  const row=attSheetData[idx];
  row.slots[slot]=row.slots[slot]==='present'?'absent':'present';
  const present=row.slots[slot]==='present';
  btn.className=`slot-toggle ${present?'present':'absent'}`;
  btn.innerHTML=present?CHECK_SVG:X_SVG;
  const fine=calcFine(row.slots,ATT_MODE);
  const fineEl=document.getElementById('row-fine-'+idx);
  if(fineEl){fineEl.textContent=fine>0?'₱'+fine:'—';fineEl.className=`row-fine ${fine>0?'has-fine':'no-fine'}`;}
  const slots=getActiveSlots(ATT_MODE);
  const tr=document.getElementById('att-row-'+idx);
  if(tr)tr.className=slots.some(s=>row.slots[s]==='absent')?'has-absent':'';
  updateAttSummary();
  if(STATE.currentClass?.autoSaveAtt)autoSaveAttendance();
}
function markRowAll(idx,val){if(attSheetData[idx])getActiveSlots(ATT_MODE).forEach(s=>{attSheetData[idx].slots[s]=val;});renderAttSheet();if(STATE.currentClass?.autoSaveAtt)autoSaveAttendance();}
function markAllPresent(){attSheetData.forEach(r=>getActiveSlots(ATT_MODE).forEach(s=>{r.slots[s]='present';}));renderAttSheet();showToast('All marked present','success');if(STATE.currentClass?.autoSaveAtt)autoSaveAttendance();}
function markAllAbsent(){attSheetData.forEach(r=>getActiveSlots(ATT_MODE).forEach(s=>{r.slots[s]='absent';}));renderAttSheet();showToast('All marked absent','info');if(STATE.currentClass?.autoSaveAtt)autoSaveAttendance();}

let attSaveTimeout;
function markAttendanceUnsaved(){
  const indicator=document.getElementById('att-save-indicator');
  if(indicator)indicator.style.display='inline';
  clearTimeout(attSaveTimeout);
  attSaveTimeout=setTimeout(()=>{if(indicator)indicator.style.display='none';},2000);
}
function updateAttSummary(){
  const slots=getActiveSlots(ATT_MODE);
  const present=attSheetData.filter(r=>!slots.some(s=>r.slots[s]==='absent')).length;
  const fines=attSheetData.reduce((s,r)=>s+calcFine(r.slots,ATT_MODE),0);
  document.getElementById('sum-present').textContent=present;
  document.getElementById('sum-absent').textContent=attSheetData.length-present;
  document.getElementById('sum-total').textContent=attSheetData.length;
  document.getElementById('sum-fines').textContent=fines>0?'₱'+fines:'No fine';
  markAttendanceUnsaved();
}
function filterAttSheet(){renderAttSheet();}

async function saveAttendance(){
  const ev=STATE.currentEvent;if(!ev){showToast('No event selected','error');return;}
  const slots=getActiveSlots(ATT_MODE);
  const now=new Date().toISOString();

  // Upsert attendance records for each member
  const upserts=attSheetData.map(r=>{
    const rec={event_id:ev.id,user_id:r.memberId};
    slots.forEach(s=>{rec[s]=r.slots[s]==='present'?now:null;});
    return rec;
  });

  const {error:attError}=await db
    .from('attendance_records')
    .upsert(upserts,{onConflict:'event_id,user_id'});
  if(attError){showToast('Failed to save attendance: '+attError.message,'error');return;}

  // Update local cache
  if(!ATTENDANCE[ev.id])ATTENDANCE[ev.id]={};
  attSheetData.forEach(r=>{ATTENDANCE[ev.id][r.memberId]={...r.slots};});

  // Upsert fines
  for(const r of attSheetData){
    const fine=calcFine(r.slots,ATT_MODE);
    const absentSlots=slots.filter(s=>r.slots[s]==='absent');
    if(fine>0){
      const {error:fineError}=await db
        .from('fines')
        .upsert({
          event_id:ev.id,
          user_id:r.memberId,
          class_id:STATE.currentClass.id,
          amount:fine,
          status:'unpaid',
          slot_tags:absentSlots
        },{onConflict:'event_id,user_id'});
      if(fineError)console.error('Fine upsert error:',fineError);

      // Update local cache
      if(!FINES_DATA[r.memberId])FINES_DATA[r.memberId]=[];
      const exists=FINES_DATA[r.memberId].find(f=>f.eventId===ev.id);
      if(!exists)FINES_DATA[r.memberId].push({id:'tmp',eventId:ev.id,eventName:ev.name,date:ev.date,amount:fine,status:'unpaid',reference:'',slots:absentSlots,screenshotUrl:''});
      else{exists.amount=fine;exists.slots=absentSlots;}
    }
  }

  const ind=document.getElementById('att-saved-indicator');
  if(ind){ind.style.display='block';setTimeout(()=>{ind.style.display='none';},2500);}
  updateAdminOverview();renderEvents();showToast('Attendance saved!','success');
}

async function autoSaveAttendance(){
  if(!STATE.currentClass?.autoSaveAtt)return;
  await saveAttendance();
  const autoInd=document.getElementById('att-auto-save-indicator');
  if(autoInd){autoInd.style.display='block';clearTimeout(window.autoSaveTimeout);window.autoSaveTimeout=setTimeout(()=>{autoInd.style.display='none';},1500);}
}

function exportAttCSV(){
  const ev=STATE.currentEvent;
  const slots=getActiveSlots(ATT_MODE);
  const h='Name,Student ID,'+slots.map(getSlotLabel).join(',')+',Fine\n';
  const r=attSheetData.map(r=>`${r.name},${r.sid||''},${slots.map(s=>r.slots[s]).join(',')},${calcFine(r.slots,ATT_MODE)}`).join('\n');
  downloadFile(h+r,'text/csv',`${ev?.name||'attendance'}_attendance.csv`);
}
function exportAttExcel(){
  const ev=STATE.currentEvent;
  const slots=getActiveSlots(ATT_MODE);
  const h='Name\tStudent ID\t'+slots.map(getSlotLabel).join('\t')+'\tFine\n';
  const r=attSheetData.map(r=>`${r.name}\t${r.sid||''}\t${slots.map(s=>r.slots[s]).join('\t')}\t${calcFine(r.slots,ATT_MODE)}`).join('\n');
  downloadFile(h+r,'application/vnd.ms-excel',`${ev?.name||'attendance'}_attendance.xls`);
}
function downloadFile(content,mime,filename){
  try{
    const blob=new Blob([content],{type:mime});
    if(navigator.msSaveBlob){navigator.msSaveBlob(blob,filename);}
    else{const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();setTimeout(()=>{document.body.removeChild(a);URL.revokeObjectURL(url);},100);}
    showToast('File downloaded!','success');
  }catch(e){showToast('Download failed.','error');console.error(e);}
}

function updateAdminOverview(){
  const cls=STATE.currentClass;if(!cls)return;
  const events=EVENTS_DATA[cls.id]||[];
  let totalFines=0,totalPresent=0,totalSlots=0;
  const activeSlots=getActiveSlots(ATT_MODE);
  events.forEach(ev=>{
    totalFines+=computeEventTotalFines(ev.id,ATT_MODE);
    Object.values(ATTENDANCE[ev.id]||{}).forEach(r=>{activeSlots.forEach(s=>{totalSlots++;if(r[s]==='present')totalPresent++;});});
  });
  document.getElementById('ov-members').textContent=cls.members;
  document.getElementById('ov-fines').textContent='₱'+totalFines;
  document.getElementById('ov-rate').textContent=totalSlots>0?Math.round((totalPresent/totalSlots)*100)+'%':'—';
  let pending=0;Object.values(FINES_DATA).forEach(fa=>fa.forEach(f=>{if(f.status==='pending')pending++;}));
  document.getElementById('cs-pending-disp').innerHTML=`<span class="pill ${pending>0?'pill-gold':'pill-green'}">${pending}</span> ›`;
}

/* ══════════ CALENDAR ══════════ */
const MONTHS=['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const DAYS=['Su','Mo','Tu','We','Th','Fr','Sa'];

function renderCalendar(){
  const {calYear:y,calMonth:m}=STATE;
  document.getElementById('cal-title').textContent=MONTHS[m]+' '+y;
  const firstDay=new Date(y,m,1).getDay();
  const days=new Date(y,m+1,0).getDate();
  const todayStr=new Date().toISOString().split('T')[0];
  const cls=STATE.currentClass;
  const eventsByDate={};
  (EVENTS_DATA[cls?.id]||[]).forEach(ev=>{if(!eventsByDate[ev.date])eventsByDate[ev.date]=[];eventsByDate[ev.date].push(ev);});
  let html=DAYS.map(d=>`<div class="cal-day-lbl">${d}</div>`).join('');
  html+=Array(firstDay).fill('<div class="cal-day empty"></div>').join('');
  for(let d=1;d<=days;d++){
    const ds=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const isToday=ds===todayStr;
    const hasEvents=eventsByDate[ds];
    let cls2='cal-day';
    if(isToday)cls2+=' today';
    else if(hasEvents)cls2+=' event';
    const dot=hasEvents&&!isToday?'<div class="cal-dot"></div>':'';
    html+=`<div class="${cls2}" onclick="openDayDetail('${ds}')">${d}${dot}</div>`;
  }
  document.getElementById('cal-grid').innerHTML=html;
}

function calNav(dir){
  let m=STATE.calMonth+dir,y=STATE.calYear;
  if(m<0){m=11;y--;}if(m>11){m=0;y++;}
  STATE.calMonth=m;STATE.calYear=y;renderCalendar();
}

function openDayDetail(ds){
  const cls=STATE.currentClass;
  const allEvents=EVENTS_DATA[cls?.id]||[];
  const eventsOnDay=allEvents.filter(e=>e.date===ds);
  const date=new Date(ds+'T00:00:00');
  document.getElementById('dd-title').textContent=date.toLocaleDateString('en-PH',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  document.getElementById('dd-sub').textContent=eventsOnDay.length>0?`${eventsOnDay.length} event(s) scheduled`:'No events scheduled';
  let evHtml='';
  if(eventsOnDay.length){
    evHtml=eventsOnDay.map(ev=>{
      const att=ATTENDANCE[ev.id]||{};
      const records=Object.keys(att).length;
      const totalFines=computeEventTotalFines(ev.id,ATT_MODE);
      const isAdmin=cls.role==='admin';
      return `<div class="event-card" style="margin-bottom:10px">
        <div class="event-card-name">${ev.name}</div>
        <div class="event-card-date"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${formatDate(ev.date)}</div>
        ${ev.desc?`<div style="font-size:12px;color:var(--text2);margin-bottom:8px">${ev.desc}</div>`:''}
        <div class="event-card-footer">
          <div class="event-stats"><div class="event-stat"><strong>${records}</strong> records</div><div class="event-stat"><strong style="color:var(--red)">₱${totalFines}</strong> total fines</div></div>
          ${isAdmin?`<button class="btn btn-gold btn-sm" onclick="closeModal('m-day-detail');openAttendance('${ev.id}')">Attendance</button>`:''}
        </div>
      </div>`;
    }).join('');
  } else {
    evHtml='<div class="empty-card">No events on this date</div>';
  }
  document.getElementById('dd-events').innerHTML=evHtml;
  openModal('m-day-detail');
}

/* ══════════ MEMBER VIEWS (member-role UI) ══════════ */
function renderMemberDash(){
  const myId=STATE.user?.id;
  const myFines=(FINES_DATA[myId]||[]);
  const unpaid=myFines.filter(f=>f.status==='unpaid').reduce((s,f)=>s+f.amount,0);
  let presentCount=0,absentCount=0;
  Object.entries(ATTENDANCE).forEach(([,records])=>{const r=records[myId];if(r)getActiveSlots(ATT_MODE).forEach(s=>{r[s]==='present'?presentCount++:absentCount++;});});
  document.getElementById('mdb-present').textContent=presentCount;
  document.getElementById('mdb-absent').textContent=absentCount;
  document.getElementById('mdb-fines').textContent='₱'+unpaid;
  document.getElementById('cp-member-activity').innerHTML=`<div class="card-plain" style="margin-top:0">
    <div style="font-size:13px;font-weight:800;color:var(--text);margin-bottom:10px">Recent Activity</div>
    ${myFines.map(f=>`<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
      <span style="font-size:16px;font-weight:900;font-family:var(--mono);color:var(--gold)">₱${f.amount}</span>
      <div style="flex:1"><div style="font-size:12px;font-weight:700">${f.eventName}</div><div style="font-size:10px;font-family:var(--mono);color:var(--text3)">${formatDate(f.date)}</div></div>
      <span class="pill ${f.status==='paid'?'pill-green':f.status==='pending'?'pill-gold':'pill-red'}">${f.status}</span>
    </div>`).join('')||'<div class="empty-card" style="padding:20px 0">No activity</div>'}
  </div>`;
}

function renderMyAttendance(){
  const myId=STATE.user?.id;
  const myAtt=Object.entries(ATTENDANCE).map(([evId,records])=>{
    const cls=STATE.currentClass;
    const ev=(EVENTS_DATA[cls?.id]||[]).find(e=>e.id===evId);
    const r=records[myId];
    if(!r||!ev)return '';
    const slots=getActiveSlots(ATT_MODE);
    const fine=calcFine(r,ATT_MODE);
    return `<div class="my-att-card"><div class="my-att-header"><div><div class="my-att-event">${ev.name}</div><div class="my-att-date">${formatDate(ev.date)}</div></div><div class="my-att-fine ${fine>0?'has-fine':'no-fine'}">${fine>0?'₱'+fine:'No Fine'}</div></div>
      <div class="slots-grid ${ATT_MODE==='simple'?'simple':'full'}">${slots.map(s=>{const val=r[s]||'present';return `<div class="slot-box ${val}"><div class="slot-name">${getSlotLabel(s)}</div><div class="slot-status ${val}">${val==='present'?'Present':'Absent'}</div></div>`;}).join('')}</div>
    </div>`;
  }).filter(Boolean);
  document.getElementById('cv-my-att-list').innerHTML=myAtt.length?myAtt.join(''):'<div class="empty-card">No attendance records yet</div>';
}

function renderMyFines(){
  const myId=STATE.user?.id;
  const myFines=FINES_DATA[myId]||[];
  const totalUnpaid=myFines.filter(f=>f.status==='unpaid').reduce((s,f)=>s+f.amount,0);
  let html='';
  if(totalUnpaid>0)html+=`<div style="background:var(--red-dim);border:1px solid rgba(240,68,56,.3);border-radius:var(--r);padding:14px 16px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center"><div style="font-weight:800;font-size:13px">Total Due</div><div style="font-size:22px;font-weight:900;font-family:var(--mono);color:var(--red)">₱${totalUnpaid}</div></div>`;
  const grouped={};
  myFines.forEach(f=>{if(!grouped[f.eventId])grouped[f.eventId]=[];grouped[f.eventId].push(f);});
  html+=Object.entries(grouped).map(([evId,fines])=>{
    const ev=(EVENTS_DATA[STATE.currentClass?.id]||[]).find(e=>e.id===evId);
    const evTotal=fines.reduce((s,f)=>s+f.amount,0);
    const hasUnpaid=fines.some(f=>f.status==='unpaid');
    return `<div class="fine-event-group">
      <div class="fine-event-header" onclick="this.parentElement.classList.toggle('open')">
        <div><div class="fine-event-name">${ev?.name||fines[0].eventName}</div><div style="font-size:11px;color:var(--text2);font-family:var(--mono)">${formatDate(fines[0].date)}</div></div>
        <div style="text-align:right">
          <div class="fine-event-total">₱${evTotal}</div>
          <span class="pill ${fines.every(f=>f.status==='paid')?'pill-green':fines.some(f=>f.status==='pending')?'pill-gold':'pill-red'}">${fines.every(f=>f.status==='paid')?'Paid':fines.some(f=>f.status==='pending')?'Pending':'Unpaid'}</span>
        </div>
      </div>
      <div class="fine-event-body">
        ${fines.map(f=>`<div class="fine-slot-row">
          <div>
            <div class="fine-slot-name">${f.slots?f.slots.map(getSlotLabel).join(', '):'All Slots'}</div>
            ${f.reference?`<div style="font-size:10px;font-family:var(--mono);color:var(--text3)">Ref: ${f.reference}</div>`:''}
          </div>
          <div style="text-align:right">
            <div class="fine-slot-amount">₱${f.amount}</div>
            <div style="margin-top:4px"><span class="pill ${f.status==='paid'?'pill-green':f.status==='pending'?'pill-gold':'pill-red'}">${f.status}</span></div>
          </div>
        </div>`).join('')}
        ${hasUnpaid?`<div style="margin-top:10px;display:flex;gap:8px">
          <button class="btn btn-gold" style="flex:1;border-radius:50px" onclick="openPayFineEvent('${evId}','all')">Pay All (₱${fines.filter(f=>f.status==='unpaid').reduce((s,f)=>s+f.amount,0)})</button>
          <button class="btn btn-ghost" style="flex:1;border-radius:50px" onclick="openPayFineEvent('${evId}','slot')">Pay per Slot</button>
        </div>`:''}
      </div>
    </div>`;
  }).join('');
  document.getElementById('cv-my-fines-list').innerHTML=html||'<div class="empty-card">No fines! You\'re all caught up.</div>';
}

/* ══════════ PAYMENT FLOW ══════════ */
function openPayFineEvent(evId,mode){
  const myId=STATE.user?.id;
  const myFines=FINES_DATA[myId]||[];
  const evFines=myFines.filter(f=>f.eventId===evId&&f.status==='unpaid');
  if(!evFines.length){showToast('No unpaid fines for this event','info');return;}
  payFineData={evId,fines:evFines};
  setPayMode(mode);
  const total=evFines.reduce((s,f)=>s+f.amount,0);
  document.getElementById('pay-fine-sub').textContent=`${evFines[0].eventName} — Total ₱${total}`;
  setupPayFineModal();
  openModal('m-pay-fine');
}

function setPayMode(mode){
  payMode=mode;
  const allBtn=document.getElementById('pay-all-btn');
  const slotBtn=document.getElementById('pay-slot-btn');
  const slotSelect=document.getElementById('pay-slot-select');
  allBtn.className=`btn btn-sm ${mode==='all'?'btn-gold':'btn-ghost'}`;
  allBtn.style.flex='1';
  slotBtn.className=`btn btn-sm ${mode==='slot'?'btn-gold':'btn-ghost'}`;
  slotBtn.style.flex='1';
  slotSelect.style.display=mode==='slot'?'block':'none';
  if(mode==='slot'&&payFineData){
    const checks=document.getElementById('pay-slot-checkboxes');
    checks.innerHTML=payFineData.fines.map((f,i)=>`
      <label style="display:flex;align-items:center;gap:10px;padding:8px;background:var(--surface2);border:1px solid var(--border);border-radius:var(--r-sm);margin-bottom:6px;cursor:pointer">
        <input type="checkbox" id="slot-check-${i}" checked onchange="updatePayTotal()" style="width:16px;height:16px;accent-color:var(--gold)"/>
        <div style="flex:1"><div style="font-size:13px;font-weight:700">${f.slots?f.slots.map(getSlotLabel).join(', '):'All'}</div></div>
        <div style="font-family:var(--mono);font-weight:700;color:var(--red)">₱${f.amount}</div>
      </label>`).join('');
    updatePayTotal();
  }
}

function updatePayTotal(){
  if(!payFineData)return;
  let total=0;
  payFineData.fines.forEach((f,i)=>{if(document.getElementById('slot-check-'+i)?.checked)total+=f.amount;});
  document.getElementById('pay-selected-total').textContent='₱'+total;
}

function setupPayFineModal(){
  const pc=PAYMENT_CHANNEL;
  document.getElementById('pay-ch-label').textContent=pc.label||'GCash';
  document.getElementById('pay-ch-name').textContent=pc.name||'—';
  document.getElementById('pay-ch-number').textContent=pc.number||'—';
  const instrEl=document.getElementById('pay-ch-instr');
  instrEl.textContent=pc.instr||'';instrEl.style.display=pc.instr?'block':'none';
  const qrImg=document.getElementById('pay-qr-img');
  qrImg.src=pc.qrDataUrl||'';qrImg.style.display=pc.qrDataUrl?'block':'none';
  document.getElementById('pay-ref').value='';
  document.getElementById('ref-validate').textContent='';
  const zone=document.getElementById('pay-screenshot-zone');
  zone.classList.remove('has-file');
  document.getElementById('pay-screenshot-preview').innerHTML='<div class="upload-icon"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div><div class="upload-text"><strong>Click to upload</strong></div>';
  selectedScreenshotFile=null;
}

function validateRef(){
  const val=document.getElementById('pay-ref').value.trim();
  const el=document.getElementById('ref-validate');
  if(!val){el.textContent='';return;}
  if(!/^\d+$/.test(val)){el.textContent='Numbers only';el.style.color='var(--red)';return;}
  const {min,max}=REF_FORMAT;
  if(val.length<min||val.length>max){el.textContent=`Must be ${min}–${max} digits (${val.length} entered)`;el.style.color='var(--red)';return;}
  el.textContent='Valid reference number';el.style.color='var(--emerald)';
}

function handleScreenshotSelect(input){
  if(!input.files[0])return;
  selectedScreenshotFile=input.files[0];
  document.getElementById('pay-screenshot-zone').classList.add('has-file');
  document.getElementById('pay-screenshot-preview').innerHTML=`<div class="upload-icon"><svg viewBox="0 0 24 24" stroke="var(--emerald)"><polyline points="20 6 9 17 4 12"/></svg></div><div class="upload-text"><strong>${selectedScreenshotFile.name}</strong></div>`;
}

async function submitPayment(){
  const ref=document.getElementById('pay-ref').value.trim();
  const {min,max}=REF_FORMAT;
  if(!ref||!/^\d+$/.test(ref)||ref.length<min||ref.length>max){showToast('Enter a valid reference number','error');return;}
  if(!selectedScreenshotFile){showToast('Please upload payment screenshot','error');return;}
  if(!payFineData){showToast('No fine data','error');return;}
  const {fines}=payFineData;
  const selectedFines=payMode==='all'?fines:fines.filter((_,i)=>document.getElementById('slot-check-'+i)?.checked);

  for(const f of selectedFines){
    const {error}=await db
      .from('fines')
      .update({status:'pending',reference_number:ref})
      .eq('id',f.id);
    if(!error){f.status='pending';f.reference=ref;f.screenshotUrl='[uploaded]';}
  }
  closeModal('m-pay-fine');renderMyFines();
  showToast('Payment submitted! Awaiting verification.','success');
}

function renderPendingPayments(){
  const pendingList=[],historyList=[];
  Object.entries(FINES_DATA).forEach(([mid,fa])=>{
    const mem=MEMBERS.find(m=>m.id===mid);
    fa.forEach(f=>{
      if(f.status==='pending')pendingList.push({...f,mid,memberName:mem?.name||'—'});
      if(f.status!=='unpaid')historyList.push({...f,mid,memberName:mem?.name||'—'});
    });
  });
  document.getElementById('pending-payments-list').innerHTML=pendingList.length
    ?pendingList.map(f=>`<div class="pending-card">
      <div class="pending-header"><div><div class="pending-name">${f.memberName}</div><div class="pending-meta">${f.eventName} · ${formatDate(f.date)}</div></div><div class="pending-amount">₱${f.amount}</div></div>
      <div class="ref-display">Ref: ${f.reference||'—'}</div>
      ${f.slots?`<div style="font-size:11px;color:var(--text2);margin-bottom:8px">Slots: ${f.slots.map(getSlotLabel).join(', ')}</div>`:''}
      <div class="pending-btns"><button class="btn btn-success" style="flex:1" onclick="approvePayment('${f.id}','${f.mid}')">Approve</button><button class="btn btn-danger" style="flex:1" onclick="rejectPayment('${f.id}','${f.mid}')">Reject</button></div>
    </div>`).join('')
    :'<div class="empty-card">No pending payments</div>';
  document.getElementById('payment-history-list').innerHTML=historyList.length
    ?historyList.map(f=>`<div style="display:flex;align-items:center;gap:10px;padding:8px;background:var(--surface2);border:1px solid var(--border);border-radius:var(--r-sm);margin-bottom:6px">
      <div style="flex:1"><div style="font-size:13px;font-weight:700">${f.memberName}</div><div style="font-size:10px;font-family:var(--mono);color:var(--text2)">${f.eventName} · Ref: ${f.reference||'—'}</div></div>
      <div style="font-family:var(--mono);font-size:14px;font-weight:700;color:var(--gold)">₱${f.amount}</div>
      <span class="pill ${f.status==='paid'?'pill-green':'pill-gold'}">${f.status}</span>
    </div>`).join('')
    :'<div style="text-align:center;padding:20px;color:var(--text3);font-size:13px">No history</div>';
}

async function approvePayment(fineId,mid){
  const {error}=await db.from('fines').update({status:'paid',verified_at:new Date().toISOString()}).eq('id',fineId);
  if(error){showToast('Failed to approve','error');return;}
  const f=(FINES_DATA[mid]||[]).find(x=>x.id===fineId);
  if(f)f.status='paid';
  renderPendingPayments();updateAdminOverview();showToast('Payment approved!','success');
}
async function rejectPayment(fineId,mid){
  const {error}=await db.from('fines').update({status:'unpaid',reference_number:null}).eq('id',fineId);
  if(error){showToast('Failed to reject','error');return;}
  const f=(FINES_DATA[mid]||[]).find(x=>x.id===fineId);
  if(f){f.status='unpaid';f.reference='';f.screenshotUrl='';}
  renderPendingPayments();showToast('Payment rejected.','info');
}

function openStudentProfile(mid){
  activeProfileMemberId=mid;
  const mem=MEMBERS.find(m=>m.id===mid);if(!mem)return;
  document.getElementById('sp-avatar').textContent=mem.initials;
  document.getElementById('sp-name').textContent=mem.name;
  document.getElementById('sp-meta').textContent=`${mem.sid||'—'} · ${mem.email||'—'}`;
  const suspended=mem.status==='suspended';
  document.getElementById('sp-status-badge').className=`pill ${suspended?'pill-red':mem.role==='admin'?'pill-gold':mem.role==='creator'?'pill-purple':'pill-green'}`;
  document.getElementById('sp-status-badge').textContent=suspended?'Suspended':mem.role==='creator'?'Creator':mem.role==='admin'?'Admin':'Active';
  const suspBtn=document.getElementById('sp-suspend-btn');
  suspBtn.className=`btn btn-sm ${suspended?'btn-success':'btn-danger'}`;
  suspBtn.textContent=suspended?'Reactivate':'Suspend';
  const promoteBtn=document.getElementById('sp-promote-btn');
  const isCreator=STATE.currentClass?.isCreator;
  if(isCreator&&mem.role!=='creator'){
    promoteBtn.style.display='';
    promoteBtn.textContent=mem.role==='admin'?'Demote to Member':'Promote to Admin';
    promoteBtn.className=`btn btn-sm ${mem.role==='admin'?'btn-ghost':'btn-gold'}`;
  } else {promoteBtn.style.display='none';}
  const cls=STATE.currentClass;
  const events=EVENTS_DATA[cls?.id]||[];
  const activeSlots=getActiveSlots(ATT_MODE);
  const attHtml=events.map(ev=>{
    const r=ATTENDANCE[ev.id]?.[mid];if(!r)return '';
    const fine=calcFine(r,ATT_MODE);
    return `<div class="my-att-card" style="margin-bottom:8px"><div class="my-att-header"><div><div class="my-att-event">${ev.name}</div><div class="my-att-date">${formatDate(ev.date)}</div></div><div class="my-att-fine ${fine>0?'has-fine':'no-fine'}">${fine>0?'₱'+fine:'Clear'}</div></div>
      <div class="slots-grid ${ATT_MODE==='simple'?'simple':'full'}">${activeSlots.map(s=>{const val=r[s]||'present';return `<div class="slot-box ${val}"><div class="slot-name">${getSlotLabel(s)}</div><div class="slot-status ${val}">${val==='present'?'Present':'Absent'}</div></div>`;}).join('')}</div></div>`;
  }).filter(Boolean).join('');
  document.getElementById('sp-att').innerHTML=attHtml||'<div class="empty-card">No records</div>';
  const fines=FINES_DATA[mid]||[];
  document.getElementById('sp-fines').innerHTML=fines.length?fines.map(f=>`<div class="my-fine-item"><div class="my-fine-left"><div class="my-fine-event">${f.eventName}</div><div class="my-fine-date">${formatDate(f.date)}</div></div><div><div class="my-fine-amount">₱${f.amount}</div><span class="pill ${f.status==='paid'?'pill-green':f.status==='pending'?'pill-gold':'pill-red'}">${f.status}</span></div></div>`).join(''):'<div class="empty-card">No fines</div>';
  const payments=fines.filter(f=>f.status!=='unpaid');
  document.getElementById('sp-payments').innerHTML=payments.length?payments.map(f=>`<div class="my-fine-item"><div class="my-fine-left"><div class="my-fine-event">${f.eventName}</div><div class="my-fine-date">Ref: ${f.reference||'—'}</div></div><div><div class="my-fine-amount">₱${f.amount}</div><span class="pill ${f.status==='paid'?'pill-green':'pill-gold'}">${f.status}</span></div></div>`).join(''):'<div class="empty-card">No payments</div>';
  document.querySelectorAll('.profile-tab-btn').forEach((b,i)=>b.classList.toggle('active',i===0));
  document.querySelectorAll('.profile-tab-content').forEach((c,i)=>c.classList.toggle('active',i===0));
  openModal('m-student-profile');
}

function switchProfileTab(tabId,btn){
  document.querySelectorAll('.profile-tab-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.profile-tab-content').forEach(c=>c.classList.remove('active'));
  btn.classList.add('active');document.getElementById(tabId)?.classList.add('active');
}

async function toggleSuspend(){
  const mem=MEMBERS.find(m=>m.id===activeProfileMemberId);if(!mem)return;
  const newStatus=mem.status==='suspended'?'approved':'suspended';
  const {error}=await db.from('class_members').update({status:newStatus}).eq('class_id',STATE.currentClass.id).eq('user_id',mem.id);
  if(error){showToast('Failed to update status','error');return;}
  mem.status=mem.status==='suspended'?'active':'suspended';
  openStudentProfile(activeProfileMemberId);renderMembers();
  showToast(mem.status==='suspended'?'Student suspended':'Student reactivated','info');
}

async function togglePromote(){
  const mem=MEMBERS.find(m=>m.id===activeProfileMemberId);if(!mem)return;
  if(!STATE.currentClass?.isCreator){showToast('Only the class creator can promote/demote','error');return;}
  const newRole=mem.role==='admin'?'member':'admin';
  const {error}=await db.from('class_members').update({role:newRole}).eq('class_id',STATE.currentClass.id).eq('user_id',mem.id);
  if(error){showToast('Failed to update role','error');return;}
  mem.role=newRole;
  openStudentProfile(activeProfileMemberId);renderMembers();
  showToast(mem.role==='admin'?`${mem.name} promoted to Admin!`:`${mem.name} demoted to Member`,'success');
}

function resetStudentPw(){const mem=MEMBERS.find(m=>m.id===activeProfileMemberId);if(!mem)return;showToast(`Reset link sent to ${mem.email}`,'success');}

/* ══════════ FINE SETTINGS ══════════ */
function renderFineSettingsFields(){
  const slots=getActiveSlots(ATT_MODE);
  const labels={am_in:'AM In',am_out:'AM Out',pm_in:'PM In',pm_out:'PM Out'};
  document.getElementById('fine-settings-fields').innerHTML=slots.map(s=>`
    <div class="modal-field">
      <label>${labels[s]} Fine (₱)</label>
      <input type="number" id="fs-${s.replace('_','-')}" value="${FINE_SETTINGS[s]||25}" min="0" step="5" oninput="updateFinePreview()"/>
    </div>`).join('');
  updateFinePreview();
}
function updateFinePreview(){
  const slots=getActiveSlots(ATT_MODE);
  const total=slots.reduce((s,slot)=>{const el=document.getElementById('fs-'+slot.replace('_','-'));return s+(el?parseInt(el.value)||0:0);},0);
  const el=document.getElementById('fine-preview-total');if(el)el.textContent='₱'+total;
}
function loadFineSettings(){
  const stored=JSON.parse(localStorage.getItem('fine-settings')||'{}');
  Object.assign(FINE_SETTINGS,stored);
  REF_FORMAT.min=parseInt(localStorage.getItem('ref-min')||10);
  REF_FORMAT.max=parseInt(localStorage.getItem('ref-max')||12);
  document.getElementById('fs-ref-min').value=REF_FORMAT.min;
  document.getElementById('fs-ref-max').value=REF_FORMAT.max;
  const fineDisp=document.getElementById('cs-fine-disp');
  if(fineDisp)fineDisp.textContent=`₱${FINE_SETTINGS.am_in}/slot ›`;
}
function saveFineSettings(){
  const slots=getActiveSlots(ATT_MODE);
  slots.forEach(s=>{const v=parseInt(document.getElementById('fs-'+s.replace('_','-'))?.value)||0;FINE_SETTINGS[s]=v;});
  localStorage.setItem('fine-settings',JSON.stringify(FINE_SETTINGS));
  REF_FORMAT.min=parseInt(document.getElementById('fs-ref-min').value)||10;
  REF_FORMAT.max=parseInt(document.getElementById('fs-ref-max').value)||12;
  localStorage.setItem('ref-min',REF_FORMAT.min);localStorage.setItem('ref-max',REF_FORMAT.max);
  const fineDisp=document.getElementById('cs-fine-disp');
  if(fineDisp)fineDisp.textContent=`₱${FINE_SETTINGS.am_in}/slot ›`;
  closeModal('m-fine-settings');showToast('Fine settings saved!','success');
}

/* ══════════ PAYMENT CHANNEL ══════════ */
function loadPaymentChannel(){
  PAYMENT_CHANNEL.label=localStorage.getItem('pc-label')||'GCash';
  PAYMENT_CHANNEL.name=localStorage.getItem('pc-name')||'';
  PAYMENT_CHANNEL.number=localStorage.getItem('pc-number')||'';
  PAYMENT_CHANNEL.instr=localStorage.getItem('pc-instr')||'';
  PAYMENT_CHANNEL.qrDataUrl=localStorage.getItem('pc-qr')||'';
  ['label','name','number','instr'].forEach(k=>{const el=document.getElementById('pc-'+k);if(el)el.value=PAYMENT_CHANNEL[k]||'';});
  if(PAYMENT_CHANNEL.qrDataUrl){
    document.getElementById('qr-upload-zone').classList.add('has-file');
    document.getElementById('qr-upload-preview').innerHTML=`<img src="${PAYMENT_CHANNEL.qrDataUrl}" style="max-width:100px;border-radius:8px"/><div class="upload-text" style="margin-top:6px;font-size:11px">QR saved</div>`;
  }
  if(PAYMENT_CHANNEL.name){const d=document.getElementById('cs-pay-disp');if(d)d.textContent=`${PAYMENT_CHANNEL.label} · ${PAYMENT_CHANNEL.number||'set'} ›`;}
}
function handleQRSelect(input){
  if(!input.files[0])return;
  qrImageFile=input.files[0];
  const reader=new FileReader();
  reader.onload=e=>{
    PAYMENT_CHANNEL.qrDataUrl=e.target.result;
    document.getElementById('qr-upload-zone').classList.add('has-file');
    document.getElementById('qr-upload-preview').innerHTML=`<img src="${e.target.result}" style="max-width:100px;border-radius:8px"/><div class="upload-text" style="margin-top:6px;font-size:11px">${qrImageFile.name}</div>`;
  };
  reader.readAsDataURL(qrImageFile);
}
function savePaymentChannel(){
  ['label','name','number','instr'].forEach(k=>{const v=document.getElementById('pc-'+k)?.value?.trim()||'';PAYMENT_CHANNEL[k]=v;localStorage.setItem('pc-'+k,v);});
  if(PAYMENT_CHANNEL.qrDataUrl)localStorage.setItem('pc-qr',PAYMENT_CHANNEL.qrDataUrl);
  const d=document.getElementById('cs-pay-disp');
  if(d)d.textContent=`${PAYMENT_CHANNEL.label} · ${PAYMENT_CHANNEL.number||'set'} ›`;
  closeModal('m-payment-channel');showToast('Payment channel saved!','success');
}

/* ══════════ AUTH FORMS ══════════ */
function changePassword(){
  const cur=document.getElementById('cpw-cur').value;
  const n=document.getElementById('cpw-new').value;
  const c=document.getElementById('cpw-confirm').value;
  const err=document.getElementById('cpw-err');err.style.display='none';
  if(!cur){err.textContent='Current password is required.';err.style.display='block';return;}
  if(n.length<8){err.textContent='New password must be at least 8 characters.';err.style.display='block';return;}
  if(n!==c){err.textContent='Passwords do not match.';err.style.display='block';return;}
  db.auth.updateUser({password:n}).then(({error})=>{
    if(error){err.textContent=error.message;err.style.display='block';return;}
    closeModal('m-change-pw');['cpw-cur','cpw-new','cpw-confirm'].forEach(id=>document.getElementById(id).value='');
    showToast('Password changed!','success');
  });
}

/* ══════════ CREATE / JOIN CLASS ══════════ */
let newClassId=null;
async function createClass(){
  const name=document.getElementById('new-class-name').value.trim();
  if(!name){showToast('Enter a class name','error');return;}
  const desc=document.getElementById('new-class-desc').value.trim();
  const requireApproval=document.getElementById('nc-approval').checked;

  const {data,error}=await db
    .from('classes')
    .insert({
      created_by:STATE.user.id,
      name,
      description:desc,
      attendance_type:'AM/PM In/Out',
      fine_amount:50,
      require_approval:requireApproval,
      include_admin_in_attendance:true,
    })
    .select()
    .single();
  if(error){showToast('Failed to create class: '+error.message,'error');return;}

  // Auto-join as admin
  const {error:cmError}=await db.from('class_members').insert({class_id:data.id,user_id:STATE.user.id,role:'admin',status:'approved'});
  if(cmError){showToast('Class created but failed to add you as admin: '+cmError.message,'error');return;}

  const newCls={id:data.id,name,iconClass:'gold',role:'admin',isCreator:true,members:1,desc,pinned:false,createdAt:new Date(data.created_at).getTime(),code:data.join_code||'—',joinRequireApproval:requireApproval,attMode:'full',autoSaveAtt:false};
  CLASSES.push(newCls);
  EVENTS_DATA[data.id]=[];
  newClassId=data.id;
  document.getElementById('invite-link').textContent=`https://itrack.app/join/${data.join_code||'—'}`;
  document.getElementById('join-code').textContent=data.join_code||'—';
  document.getElementById('create-class-form').style.display='none';
  document.getElementById('create-class-success').style.display='block';
  renderClasses();
}

function goToNewClass(){
  closeModal('m-create-class');
  document.getElementById('create-class-form').style.display='block';
  document.getElementById('create-class-success').style.display='none';
  document.getElementById('new-class-name').value='';
  document.getElementById('new-class-desc').value='';
  if(newClassId)openClass(newClassId);
}

async function joinClass(){
  try {
    const code=document.getElementById('join-code-input').value.trim().toUpperCase();
    console.log('Join class called with code:', code);
    if(!code){showToast('Enter a class code','error');return;}

    console.log('About to query classes table...');
    const queryPromise = db
      .from('classes')
      .select('*')
      .eq('join_code',code)
      .single();
    
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Query timeout after 10 seconds')), 10000)
    );
    
    const {data:classData,error:classError} = await Promise.race([queryPromise, timeoutPromise]).catch(err => ({error: err}));
    console.log('Class lookup result:', classData, classError);
    if(classError){showToast('Class not found. Check the code and try again. Error: '+classError.message,'error');return;}

    // Check if already a member
    const {data:existingMember}=await db
      .from('class_members')
      .select('*')
      .eq('class_id',classData.id)
      .eq('user_id',STATE.user.id)
      .single();
    if(existingMember){showToast('You are already in this class.','info');closeModal('m-join-class');return;}

    const status=classData.require_approval?'pending':'approved';
    const {error}=await db
      .from('class_members')
    .insert({class_id:classData.id,user_id:STATE.user.id,role:'member',status});
  if(error){showToast('Failed to join class: '+error.message,'error');return;}

  if(status==='approved'){
    const newCls={id:classData.id,name:classData.name,iconClass:'gray',role:'member',isCreator:false,members:0,desc:classData.description||'',pinned:false,createdAt:new Date(classData.created_at).getTime(),code:classData.join_code,joinRequireApproval:classData.require_approval,attMode:classData.attendance_type==='Simple'?'simple':'full',autoSaveAtt:false};
    CLASSES.push(newCls);
    EVENTS_DATA[classData.id]=[];
    showToast(`Joined ${classData.name}!`,'success');
  } else {
    showToast('Request sent! Awaiting admin approval.','info');
  }
  closeModal('m-join-class');
  document.getElementById('join-code-input').value='';
  renderClasses();
  } catch(err) {
    console.error('joinClass error:', err);
    showToast('Error: '+err.message,'error');
  }
}

async function confirmLeaveClass(){
  const cls=STATE.currentClass;if(!cls)return;
  const {error}=await db
    .from('class_members')
    .delete()
    .eq('class_id',cls.id)
    .eq('user_id',STATE.user.id);
  if(error){showToast('Failed to leave class','error');return;}
  const idx=CLASSES.findIndex(c=>c.id===cls.id);
  if(idx!==-1)CLASSES.splice(idx,1);
  closeModal('m-leave-confirm');
  goBack('s-app');renderClasses();showToast('Left class','info');
}
function leaveClass(){confirmLeaveClass();}

/* ══════════ CSV IMPORT ══════════ */
function handleCSVSelect(input){
  if(!input.files[0])return;
  const reader=new FileReader();
  reader.onload=e=>parseCSV(e.target.result,input.files[0].name);
  reader.readAsText(input.files[0]);
}
function parseCSV(text,fname){
  const lines=text.trim().split(/\r?\n/).filter(l=>l.trim());
  if(lines.length<2){showToast('CSV needs header + data','error');return;}
  const header=lines[0].split(',').map(h=>h.trim().toLowerCase());
  csvRows=lines.slice(1).map(line=>{const cols=line.split(',').map(c=>c.trim());return {name:cols[header.indexOf('name')]||'',sid:cols[header.indexOf('student_id')]||'',email:cols[header.indexOf('email')]||''};}).filter(r=>r.name);
  const prev=document.getElementById('csv-preview');prev.style.display='block';
  prev.innerHTML=`<table class="csv-table"><thead><tr><th>#</th><th>Name</th><th>Student ID</th><th>Email</th></tr></thead><tbody>${csvRows.map((r,i)=>`<tr><td>${i+1}</td><td>${r.name}</td><td>${r.sid||'—'}</td><td>${r.email||'—'}</td></tr>`).join('')}</tbody></table>`;
  document.getElementById('csv-import-btn').disabled=false;
  document.getElementById('csv-upload-zone').classList.add('has-file');
  document.getElementById('csv-upload-preview').innerHTML=`<div class="upload-icon"><svg viewBox="0 0 24 24" stroke="var(--emerald)"><polyline points="20 6 9 17 4 12"/></svg></div><div class="upload-text"><strong>${fname}</strong> (${csvRows.length} rows)</div>`;
}
async function runImport(){
  const btn=document.getElementById('csv-import-btn');btn.disabled=true;
  const prog=document.getElementById('csv-progress');prog.style.display='block';
  for(let i=0;i<csvRows.length;i++){
    const r=csvRows[i];
    document.getElementById('csv-progress-text').textContent=`Importing ${i+1}/${csvRows.length}: ${r.name}…`;
    document.getElementById('csv-progress-bar').style.width=`${Math.round(((i+1)/csvRows.length)*100)}%`;
    const initials=r.name.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
    MEMBERS.push({id:'csv-'+Date.now()+i,name:r.name,initials,sid:r.sid,email:r.email,role:'member',status:'active',fines:0});
    await new Promise(res=>setTimeout(res,100));
  }
  if(STATE.currentClass)STATE.currentClass.members+=csvRows.length;
  prog.style.display='none';
  const res=document.getElementById('csv-result');res.style.display='block';
  res.innerHTML=`<div style="background:var(--emerald-dim);border:1px solid rgba(16,217,160,.3);border-radius:var(--r-sm);padding:12px;font-size:13px;color:var(--emerald)">Imported ${csvRows.length} students successfully! They will appear in the list, but they must sign up via the app to access the class.</div>`;
  renderMembers();updateAdminOverview();showToast(`${csvRows.length} students imported!`,'success');
}

/* ══════════ NOTIFICATIONS ══════════ */
function renderNotifications(){
  document.getElementById('notif-list').innerHTML=NOTIFS.length
    ?NOTIFS.map((n,i)=>`<div class="notif-item" style="cursor:pointer;border-radius:var(--r);padding:14px;background:var(--surface2);border:1px solid var(--border);transition:all .2s" onclick="openNotification(${i})"><div class="notif-dot ${n.read?'read':''}"></div><div><div class="notif-title">${n.title}</div><div class="notif-msg">${n.msg}</div><div class="notif-time">${n.time}</div></div></div>`).join('')
    :'<div class="empty-card">No notifications</div>';
}
function openNotification(idx,redirect){
  const n=NOTIFS[idx];
  if(n){
    n.read=true;
    playNotifSound();
    renderNotifications();
    if(redirect){
      closeModal('m-see-all');
      if(redirect.type==='class')openClass(redirect.id);
      else if(redirect.type==='event')goTo('s-class');
      else if(redirect.type==='fine')switchPage('profile');
    }
    showToast(n.msg,'info');
  }
}
function renderNotificationsInSettings(){
  const list=document.getElementById('settings-notif-list');
  if(!list)return;
  list.innerHTML=NOTIFS.length?NOTIFS.map((n,i)=>`
    <div style="cursor:pointer;border-radius:var(--r-sm);padding:10px;background:var(--surface2);border:1px solid ${n.read?'var(--border)':'var(--gold)'};transition:all .2s" onclick="openNotification(${i})">
      <div style="font-size:12px;font-weight:700;color:var(--text)">${n.title}</div>
      <div style="font-size:11px;color:var(--text2);margin-top:4px">${n.msg}</div>
      <div style="font-size:10px;color:var(--text3);margin-top:4px">${n.time}</div>
    </div>
  `).join(''):'<div style="font-size:12px;color:var(--text3);text-align:center;padding:12px">No notifications</div>';
}

/* ══════════ FAQ ══════════ */
function renderFAQ(){
  document.getElementById('faq-list').innerHTML=FAQS.map((f,i)=>`
    <div class="faq-item" id="faq-${i}">
      <div class="faq-question" onclick="toggleFAQ(${i})">
        <div class="faq-question-text">${f.q}</div>
        <svg class="faq-chevron" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
      <div class="faq-answer">${f.a}</div>
    </div>`).join('');
}
function toggleFAQ(i){document.getElementById('faq-'+i)?.classList.toggle('open');}

/* ══════════ MODALS ══════════ */
function openModal(id){
  document.getElementById(id)?.classList.add('open');
  if(id==='m-edit-profile'){
    document.getElementById('ep-name').value=STATE.user.name||'';
    document.getElementById('ep-email').value=STATE.user.email||'';
    avatarData='';
    if(STATE.user.avatar){
      document.getElementById('ep-avatar-preview').src=STATE.user.avatar;
      document.getElementById('ep-avatar-preview').style.display='block';
      document.getElementById('ep-remove-avatar').style.display='inline-block';
      avatarData=STATE.user.avatar;
    }else{
      document.getElementById('ep-avatar-preview').style.display='none';
      document.getElementById('ep-remove-avatar').style.display='none';
    }
  }
  if(id==='m-pending-payments')renderPendingPayments();
  if(id==='m-fine-settings')renderFineSettingsFields();
  if(id==='m-att-mode'){STATE.pendingAttMode=ATT_MODE;document.getElementById('att-mode-full').classList.toggle('selected',ATT_MODE==='full');document.getElementById('att-mode-simple').classList.toggle('selected',ATT_MODE==='simple');}
}
function closeModal(id){document.getElementById(id)?.classList.remove('open');}
document.querySelectorAll('.modal-overlay').forEach(m=>m.addEventListener('click',e=>{if(e.target===m)m.classList.remove('open');}));

function sendReset(){
  const email=document.getElementById('forgot-email').value.trim();
  if(!email){showToast('Enter your email','error');return;}
  db.auth.resetPasswordForEmail(email).then(({error})=>{
    if(error){showToast('Failed to send reset email','error');return;}
    closeModal('m-forgot');showToast('Reset link sent to '+email,'success');
  });
}
function copyText(elId,msg){
  const text=document.getElementById(elId)?.textContent;
  if(text)navigator.clipboard?.writeText(text).catch(()=>{});
  showToast(msg,'success');
}

/* ══════════ TOAST ══════════ */
const TOAST_ICONS={
  success:'<polyline points="20 6 9 17 4 12"/>',
  error:'<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  info:'<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'
};
function showToast(msg,type='info'){
  const el=document.createElement('div');
  el.className=`toast ${type}`;
  el.innerHTML=`<svg viewBox="0 0 24 24">${TOAST_ICONS[type]||TOAST_ICONS.info}</svg>${msg}`;
  document.getElementById('toast-container').appendChild(el);
  let startX=0;
  el.addEventListener('touchstart',e=>{startX=e.touches[0].clientX;});
  el.addEventListener('touchmove',e=>{const diff=e.touches[0].clientX-startX;if(Math.abs(diff)>30){el.style.transform=`translateX(${diff}px) translateY(0)`;el.style.opacity=Math.max(0,1-Math.abs(diff)/100);}});
  el.addEventListener('touchend',e=>{const diff=e.changedTouches[0].clientX-startX;if(Math.abs(diff)>50){el.style.opacity='0';el.style.transform='translateX(100%) translateY(0)';setTimeout(()=>el.remove(),200);return;}el.style.transform='none';el.style.opacity='1';});
  setTimeout(()=>{el.style.opacity='0';el.style.transform='translateY(10px)';el.style.transition='all .3s';setTimeout(()=>el.remove(),300);},3000);
}

/* ══════════ UTILS ══════════ */
function formatDate(ds){if(!ds)return '—';return new Date(ds+'T00:00:00').toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});}

/* ══════════ NOTIFICATION SOUND ══════════ */
let notifSoundEnabled=true;
function playNotifSound(){
  if(!notifSoundEnabled)return;
  try{
    const audioContext=new (window.AudioContext||window.webkitAudioContext)();
    const oscillator=audioContext.createOscillator();
    const gain=audioContext.createGain();
    oscillator.connect(gain);gain.connect(audioContext.destination);
    oscillator.frequency.value=800;oscillator.type='sine';
    gain.gain.setValueAtTime(0.3,audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01,audioContext.currentTime+0.5);
    oscillator.start(audioContext.currentTime);oscillator.stop(audioContext.currentTime+0.5);
  }catch(e){}
}

/* ══════════ PROFILE & SETTINGS ══════════ */
let currentTheme='dark',currentLanguage='en';

function saveEditProfile(){
  const name=document.getElementById('ep-name')?.value.trim();
  const email=document.getElementById('ep-email')?.value.trim();
  if(!name||!email){showToast('Fill in required fields','error');return;}
  STATE.user.name=name;STATE.user.email=email;
  STATE.user.initials=name.split(' ').map(n=>n[0]).join('').substring(0,2).toUpperCase();
  if(avatarData){STATE.user.avatar=avatarData;}
  document.getElementById('profile-name-disp').textContent=name;
  document.getElementById('profile-email-disp').textContent=email;
  const profileInitEls=document.querySelectorAll('[id$="-initials"]');
  profileInitEls.forEach(el=>{
    if(STATE.user.avatar){el.style.background=`url(${STATE.user.avatar}) center/cover`;el.textContent='';}
    else{el.style.background='';el.textContent=STATE.user.initials;}
  });
  document.getElementById('top-avatar').style.background=STATE.user.avatar?`url(${STATE.user.avatar}) center/cover`:'';
  document.getElementById('top-avatar').textContent=STATE.user.avatar?'':STATE.user.initials;
  // Update in Supabase users table
  db.from('users').update({name}).eq('id',STATE.user.id).then(({error})=>{if(error)console.error('Profile update:',error);});
  avatarData='';
  closeModal('m-edit-profile');showToast('Profile updated!','success');
}

function updateNotifSettings(){
  const push=document.getElementById('push-notif-toggle')?.checked;
  const fine=document.getElementById('fine-reminder-toggle')?.checked;
  const sound=document.getElementById('notif-sound-toggle')?.checked;
  notifSoundEnabled=sound;
  localStorage.setItem('notif-settings',JSON.stringify({push,fine,sound}));
  showToast('Notification settings saved!','success');
}
function loadNotifSettings(){
  const stored=localStorage.getItem('notif-settings');
  if(stored){
    const settings=JSON.parse(stored);
    notifSoundEnabled=settings.sound!==false;
    if(document.getElementById('push-notif-toggle'))document.getElementById('push-notif-toggle').checked=settings.push!==false;
    if(document.getElementById('fine-reminder-toggle'))document.getElementById('fine-reminder-toggle').checked=settings.fine!==false;
    if(document.getElementById('notif-sound-toggle'))document.getElementById('notif-sound-toggle').checked=notifSoundEnabled;
  }
}
function saveProfileNotif(){updateNotifSettings();closeModal('m-profile-notif');}

function deleteAccountConfirm(){
  if(confirm('Are you absolutely sure? This will permanently delete your account and all data. This cannot be undone.')){
    if(confirm('Type "DELETE" to confirm')){
      showToast('Account deletion request submitted. Contact support to complete.','info');
    }
  }
}

/* ══════════ THEME ══════════ */
function selectTheme(theme){
  currentTheme=theme;
  document.getElementById('theme-dark')?.classList.toggle('selected',theme==='dark');
  document.getElementById('theme-light')?.classList.toggle('selected',theme==='light');
}
function saveTheme(){
  localStorage.setItem('theme',currentTheme);
  applyTheme(currentTheme);
  document.getElementById('theme-display')&&(document.getElementById('theme-display').textContent=(currentTheme==='light'?'Light':'Dark')+' ›');
  closeModal('m-theme-settings');showToast(`Theme changed to ${currentTheme}!`,'success');
}
function applyTheme(theme){
  if(theme==='light'){
    document.documentElement.style.setProperty('--navy','#ffffff');document.documentElement.style.setProperty('--navy2','#f8f9fa');document.documentElement.style.setProperty('--navy3','#efefef');document.documentElement.style.setProperty('--text','#0a0e1a');document.documentElement.style.setProperty('--text2','#4a5568');document.documentElement.style.setProperty('--text3','#8892b0');document.documentElement.style.setProperty('--surface','rgba(0,0,0,.03)');document.documentElement.style.setProperty('--surface2','rgba(0,0,0,.05)');document.documentElement.style.setProperty('--surface3','rgba(0,0,0,.08)');document.documentElement.style.setProperty('--border','rgba(0,0,0,.1)');document.documentElement.style.setProperty('--border2','rgba(0,0,0,.15)');
  } else {
    document.documentElement.style.setProperty('--navy','#07111f');document.documentElement.style.setProperty('--navy2','#0d1e36');document.documentElement.style.setProperty('--navy3','#162d52');document.documentElement.style.setProperty('--text','#f0f4ff');document.documentElement.style.setProperty('--text2','#9ba8c0');document.documentElement.style.setProperty('--text3','#606a82');document.documentElement.style.setProperty('--surface','rgba(255,255,255,.04)');document.documentElement.style.setProperty('--surface2','rgba(255,255,255,.07)');document.documentElement.style.setProperty('--surface3','rgba(255,255,255,.10)');document.documentElement.style.setProperty('--border','rgba(255,255,255,.09)');document.documentElement.style.setProperty('--border2','rgba(255,255,255,.14)');
  }
}
function loadTheme(){
  currentTheme=localStorage.getItem('theme')||'dark';
  document.getElementById('theme-dark')?.classList.toggle('selected',currentTheme==='dark');
  document.getElementById('theme-light')?.classList.toggle('selected',currentTheme==='light');
  applyTheme(currentTheme);
}

/* ══════════ LANGUAGE ══════════ */
function selectLanguage(lang){
  currentLanguage=lang;
  document.getElementById('lang-en')?.classList.toggle('selected',lang==='en');
  document.getElementById('lang-tl')?.classList.toggle('selected',lang==='tl');
  document.getElementById('lang-es')?.classList.toggle('selected',lang==='es');
}
function saveLanguage(){
  localStorage.setItem('language',currentLanguage);
  const langNames={en:'English',tl:'Filipino',es:'Spanish'};
  const langDisplay=document.getElementById('language-display');
  if(langDisplay)langDisplay.textContent=langNames[currentLanguage]+' ›';
  closeModal('m-language-settings');showToast(`Language changed to ${langNames[currentLanguage]}!`,'success');
}
function loadLanguage(){
  currentLanguage=localStorage.getItem('language')||'en';
  document.getElementById('lang-en')?.classList.toggle('selected',currentLanguage==='en');
  document.getElementById('lang-tl')?.classList.toggle('selected',currentLanguage==='tl');
  document.getElementById('lang-es')?.classList.toggle('selected',currentLanguage==='es');
}

/* ══════════ CLASS SETTINGS ══════════ */
async function saveClassSettings(){
  if(!STATE.currentClass)return;
  const approvalToggle=document.getElementById('cs-approval-toggle');
  const adminAttToggle=document.getElementById('cs-admin-att-toggle');
  const autoSaveToggle=document.getElementById('cs-auto-save-toggle');
  if(approvalToggle)STATE.currentClass.joinRequireApproval=approvalToggle.checked;
  if(adminAttToggle)STATE.currentClass.include_admin_in_attendance=adminAttToggle.checked;
  if(autoSaveToggle)STATE.currentClass.autoSaveAtt=autoSaveToggle.checked;
  await db.from('classes').update({
    require_approval:STATE.currentClass.joinRequireApproval,
    include_admin_in_attendance:STATE.currentClass.include_admin_in_attendance,
  }).eq('id',STATE.currentClass.id);
  showToast('Class settings saved!','success');
}
function updateClassSettingsUI(){
  if(!STATE.currentClass)return;
  const approvalToggle=document.getElementById('cs-approval-toggle');
  const adminAttToggle=document.getElementById('cs-admin-att-toggle');
  const autoSaveToggle=document.getElementById('cs-auto-save-toggle');
  if(approvalToggle)approvalToggle.checked=STATE.currentClass.joinRequireApproval||false;
  if(adminAttToggle)adminAttToggle.checked=STATE.currentClass.include_admin_in_attendance!==false;
  if(autoSaveToggle)autoSaveToggle.checked=STATE.currentClass.autoSaveAtt||false;
}

/* ══════════ CLASS NAME EDITING ══════════ */
function makeClassNameEditable(){
  const nameEl=document.getElementById('cv-class-name');
  const editEl=document.getElementById('cv-class-name-edit');
  if(!nameEl||!editEl)return;
  nameEl.style.display='none';editEl.style.display='block';editEl.value=nameEl.textContent;editEl.focus();editEl.select();
  editEl.addEventListener('input',()=>{document.getElementById('cv-class-name').textContent=editEl.value.trim()||'Class Name';});
}
async function saveClassName(){
  const editEl=document.getElementById('cv-class-name-edit');
  const nameEl=document.getElementById('cv-class-name');
  const csNameDisp=document.getElementById('cs-name-disp');
  const newName=editEl.value.trim();
  if(!newName){showToast('Class name cannot be empty','error');return;}
  if(STATE.currentClass){
    const {error}=await db.from('classes').update({name:newName}).eq('id',STATE.currentClass.id);
    if(error){showToast('Failed to update name','error');return;}
    STATE.currentClass.name=newName;nameEl.textContent=newName;csNameDisp.textContent=newName;
    CLASSES.forEach(c=>{if(c.id===STATE.currentClass.id)c.name=newName;});
    renderClasses();showToast('Class name updated!','success');
  }
  nameEl.style.display='block';editEl.style.display='none';
}
function makeClassNameEditableSettings(){
  const csNameDisp=document.getElementById('cs-name-disp');
  const csNameEdit=document.getElementById('cs-name-edit');
  if(!csNameDisp||!csNameEdit)return;
  csNameDisp.style.display='none';csNameEdit.style.display='block';csNameEdit.value=csNameDisp.textContent;csNameEdit.focus();csNameEdit.select();
  csNameEdit.addEventListener('input',()=>{const val=csNameEdit.value.trim()||'Class Name';document.getElementById('cv-class-name').textContent=val;});
}
async function saveClassNameFromSettings(){
  const csNameEdit=document.getElementById('cs-name-edit');
  const csNameDisp=document.getElementById('cs-name-disp');
  const cvClassName=document.getElementById('cv-class-name');
  const newName=csNameEdit.value.trim();
  if(!newName){showToast('Class name cannot be empty','error');return;}
  if(STATE.currentClass){
    const {error}=await db.from('classes').update({name:newName}).eq('id',STATE.currentClass.id);
    if(error){showToast('Failed to update name','error');return;}
    STATE.currentClass.name=newName;csNameDisp.textContent=newName;cvClassName.textContent=newName;
    CLASSES.forEach(c=>{if(c.id===STATE.currentClass.id)c.name=newName;});
    renderClasses();showToast('Class name updated!','success');
  }
  csNameDisp.style.display='block';csNameEdit.style.display='none';
}

/* ══════════ AVATAR ══════════ */
let avatarData='';
function handleAvatarUpload(e){
  const file=e.target.files[0];if(!file)return;
  const reader=new FileReader();
  reader.onload=ev=>{avatarData=ev.target.result;document.getElementById('ep-avatar-preview').src=avatarData;document.getElementById('ep-avatar-preview').style.display='block';document.getElementById('ep-remove-avatar').style.display='inline-block';};
  reader.readAsDataURL(file);
}
function captureAvatarPhoto(){
  const video=document.createElement('video');
  const canvas=document.getElementById('ep-avatar-canvas');
  navigator.mediaDevices.getUserMedia({video:{facingMode:'user'}}).then(stream=>{
    video.srcObject=stream;video.play();
    setTimeout(()=>{const ctx=canvas.getContext('2d');canvas.width=video.videoWidth;canvas.height=video.videoHeight;ctx.drawImage(video,0,0);avatarData=canvas.toDataURL();document.getElementById('ep-avatar-preview').src=avatarData;document.getElementById('ep-avatar-preview').style.display='block';document.getElementById('ep-remove-avatar').style.display='inline-block';stream.getTracks().forEach(t=>t.stop());},1500);
  }).catch(()=>{showToast('Camera access denied','error');});
}
function removeAvatar(){
  avatarData='';document.getElementById('ep-avatar-preview').style.display='none';document.getElementById('ep-remove-avatar').style.display='none';document.getElementById('ep-avatar-upload').value='';
}

/* ══════════ MEMBER SORTING ══════════ */
function setSortMode(mode){
  currentMemberSort=mode;
  document.getElementById('sort-latest')?.classList.toggle('btn-gold',mode==='latest');
  document.getElementById('sort-latest')?.classList.toggle('btn-ghost',mode!=='latest');
  document.getElementById('sort-alpha')?.classList.toggle('btn-gold',mode==='alpha');
  document.getElementById('sort-alpha')?.classList.toggle('btn-ghost',mode!=='alpha');
  renderMembers();
}

/* ══════════ KEYBOARD SHORTCUT ══════════ */
document.getElementById('login-pass')?.addEventListener('keydown',e=>{if(e.key==='Enter')doLogin();});

/* ══════════ INIT ══════════ */
loadFineSettings();
loadPaymentChannel();
renderFAQ();
loadTheme();
loadLanguage();