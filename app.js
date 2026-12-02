(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const demoVehicles = [
    {id:'demo-1',name:'شاحنة التوزيع 04',plate:'34-82156',driver:'محمد العلي',status:'moving',updated:'منذ دقيقة',lat:31.9539,lng:35.9106},
    {id:'demo-2',name:'مركبة الخدمات 02',plate:'21-45980',driver:'أحمد خالد',status:'stopped',updated:'منذ 18 دقيقة',lat:32.0728,lng:36.088},
    {id:'demo-3',name:'سيارة النقل 11',plate:'17-90321',driver:'غير محدد',status:'moving',updated:'منذ 3 دقائق',lat:31.991,lng:35.875},
    {id:'demo-4',name:'شاحنة الأسطول 08',plate:'45-11762',driver:'سامي يوسف',status:'offline',updated:'منذ ساعتين',lat:32.015,lng:35.728},
    {id:'demo-5',name:'مركبة المتابعة 06',plate:'12-66310',driver:'ليث محمود',status:'moving',updated:'منذ 5 دقائق',lat:31.71,lng:35.793}
  ];
  let vehicles = [...demoVehicles], mapA, mapB, markers = [], routeLayer = null, routeMarkers = [], alertCount = 0, alertKnownIds = new Set(), alertBaselineReady = false, alertPollBusy = false, alertPollTimer = null, token = sessionStorage.getItem('darb_access') || '', refreshToken = sessionStorage.getItem('darb_refresh') || '', refreshPromise = null, socketRefreshInProgress = false;
  let liveLocationPollTimer = null, liveLocationPollBusy = false;
  let apiBase = localStorage.getItem('darb_api') || 'https://darb-gps-new.tadjojo.workers.dev/api/v1', orgId = localStorage.getItem('darb_org') || '', isEnglish = false, accountLabel = sessionStorage.getItem('darb_account_label') || '';
  const statusText = {moving:'تتحرك',stopped:'متوقفة',offline:'غير متصلة'};
  const vehicleRow = v => `<tr><td><div class="vehicle-cell"><span class="vehicle-icon">▰</span>${escapeHtml(v.name)}</div></td><td dir="ltr">${escapeHtml(v.plate || '—')}</td><td>${escapeHtml(v.driver || '—')}</td><td><span class="status ${v.status}">${statusText[v.status] || 'غير معروف'}</span></td><td>${escapeHtml(v.updated || '—')}</td>${v.id?.startsWith('demo-')?'':'<td></td>'}</tr>`;
  function escapeHtml(s){return String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function renderVehicles(){
    $('vehicleRows').innerHTML=vehicles.slice(0,5).map(vehicleRow).join('');
    $('allVehicleRows').innerHTML=vehicles.map(vehicleRow).join('');
    $('vehicleCount').textContent=`${vehicles.length} مركبة`;
    const options='<option value="">اختر المركبة</option>'+vehicles.filter(v=>v.id&&!String(v.id).startsWith('demo-')).map(v=>'<option value="'+escapeHtml(v.id)+'">'+escapeHtml(v.name)+' — '+escapeHtml(v.plate)+'</option>').join('');
    ['deviceVehicle','tripVehicle'].forEach(id=>{
      const selector=$(id);
      if(selector){const selected=selector.value;selector.innerHTML=options;selector.value=selected;}
    });
  }
  function setConnection(online){$('connectionState').classList.toggle('online',online);$('connectionState').innerHTML=online?'<i></i> متصل بالخادم':'<i></i> وضع العرض التجريبي';$('demoNotice').style.display=online?'none':'flex';const label=online?(accountLabel||'مستخدم مسجل'):'مستخدم تجريبي';$('profileName').textContent=label;$('profileRole').textContent=online?'متصل بالخادم':'وضع العرض';if($('topProfileName'))$('topProfileName').textContent=label;if($('topProfileAvatar'))$('topProfileAvatar').textContent=(label.trim().charAt(0)||'د').toUpperCase();$('topProfile')?.classList.toggle('authenticated',online);$('loginBtn').style.display=online?'none':'inline-block';$('logoutBtn').style.display=online?'block':'none';}
  function initMap(id){if(!window.L||!$(id))return null;const map=L.map(id,{scrollWheelZoom:false}).setView([31.95,35.91],8);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);return map;}
  function drawMarkers(){if(!window.L)return;[mapA,mapB].filter(Boolean).forEach(map=>{markers.filter(x=>x.map===map).forEach(x=>map.removeLayer(x.marker));markers=markers.filter(x=>x.map!==map);vehicles.forEach(v=>{if(!Number.isFinite(Number(v.lat))||!Number.isFinite(Number(v.lng)))return;const color=v.status==='moving'?'#159b70':v.status==='stopped'?'#d99522':'#8b97a8';const marker=L.circleMarker([v.lat,v.lng],{radius:8,color:'#fff',weight:2,fillColor:color,fillOpacity:1}).addTo(map).bindPopup(`<b>${escapeHtml(v.name)}</b><br>${statusText[v.status]||''}<br>${escapeHtml(v.updated||'')}`);markers.push({map,marker});});});}
  function updateStats(){ $('statVehicles').textContent=vehicles.length; $('statMoving').textContent=vehicles.filter(v=>v.status==='moving').length; $('statStopped').textContent=vehicles.filter(v=>v.status==='stopped').length; $('statAlerts').textContent=alertCount; }
  function showPage(view){document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));const page=$(`page-${view}`);if(page)page.classList.add('active');document.querySelectorAll('.nav-link').forEach(a=>a.classList.toggle('active',a.dataset.view===view));const link=document.querySelector(`[data-view="${view}"]`);$('pageTitle').textContent=link?link.textContent.trim():view;$('sidebar').classList.remove('open');if(view==='map'&&mapB)setTimeout(()=>mapB.invalidateSize(),100);if(view==='overview'&&mapA)setTimeout(()=>mapA.invalidateSize(),100);if(view==='alerts'&&token)loadAlerts().catch(e=>{$('alertMessage').textContent='تعذر تحميل التنبيهات: '+e.message;});if(view==='devices'&&token)loadGpsDevices();}
  async function refreshAccessToken(){
    if(!refreshToken)throw new Error('لا يوجد رمز تحديث للجلسة.');
    if(!refreshPromise){
      refreshPromise=(async()=>{
        const response=await fetch(`${apiBase.replace(/\/$/,'')}/auth/refresh`,{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({refreshToken})
        });
        const data=await response.json().catch(()=>({}));
        if(!response.ok||!data.accessToken||!data.refreshToken)throw new Error(data.message||'تعذر تجديد جلسة الدخول.');
        token=data.accessToken;
        refreshToken=data.refreshToken;
        sessionStorage.setItem('darb_access',token);
        sessionStorage.setItem('darb_refresh',refreshToken);
        return token;
      })().finally(()=>{refreshPromise=null;});
    }
    return refreshPromise;
  }
  async function api(path,options={}){
    if(!apiBase)throw new Error('أدخل عنوان API أولاً من الإعدادات.');
    const url=`${apiBase.replace(/\/$/,'')}${path}`;
    const request=()=>{
      const headers={'Content-Type':'application/json',...(options.headers||{})};
      if(token)headers.Authorization=`Bearer ${token}`;
      return fetch(url,{...options,headers});
    };
    let response=await request();
    if(response.status===401&&refreshToken&&!path.startsWith('/auth/')){
      try{
        await refreshAccessToken();
        response=await request();
      }catch(error){
        await logout();
        throw new Error('انتهت جلسة الدخول. سجّل الدخول مجدداً للمتابعة.');
      }
    }
    if(response.status===204)return null;
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||`فشل الطلب (${response.status})`);
    return data;
  }
  async function fetchAllLatestLocations(organizationId){
    const rows=[];
    let offset=0;
    const pageSize=250;
    while(true){
      const page=await api(`/organizations/${encodeURIComponent(organizationId)}/locations/latest?limit=${pageSize}&offset=${offset}`);
      if(Array.isArray(page)){rows.push(...page);break;}
      const pageRows=Array.isArray(page?.data)?page.data:[];
      rows.push(...pageRows);
      const next=page?.nextOffset;
      if(!Number.isInteger(next)||next<=offset)break;
      offset=next;
      if(offset>1000000)throw new Error('Fleet pagination safety limit exceeded');
    }
    return rows;
  }
  function applyLatestLocation(vehicle, location){
    if(!location||!Number.isFinite(Number(location.latitude))||!Number.isFinite(Number(location.longitude)))return vehicle;
    const time=Date.parse(location.recorded_at||location.recordedAt||'');
    const age=Number.isFinite(time)?Math.max(0,Date.now()-time):Infinity;
    const mins=Math.floor(age/60000),speed=Number(location.speed_kmh??location.speedKmh??0);
    return {...vehicle,lat:Number(location.latitude),lng:Number(location.longitude),speed,heading:Number(location.heading||0),status:age>10*60000?'offline':speed<=3?'stopped':'moving',updated:mins<1?'الآن':`منذ ${mins} دقيقة`};
  }
  async function loadOrganizations(){
    if(!token)return false;
    const select=$('orgSelect');if(!select)return false;
    select.innerHTML='<option value="">جارٍ تحميل المؤسسات…</option>';
    try{
      const response=await api('/organizations');
      const rows=Array.isArray(response)?response:(Array.isArray(response?.data)?response.data:[]);
      select.innerHTML='';
      if(!rows.length){
        select.innerHTML='<option value="">لا توجد مؤسسات مرتبطة بالحساب</option>';
        orgId='';$('orgId').value='';localStorage.removeItem('darb_org');
        $('settingsMessage').textContent='لا توجد مؤسسة مرتبطة بالحساب. أنشئ مؤسسة جديدة من هذه الصفحة.';
        vehicles=[];renderVehicles();updateStats();drawMarkers();return true;
      }
      rows.forEach(org=>{const option=document.createElement('option');option.value=String(org.id);option.textContent=String(org.name||'مؤسسة');select.appendChild(option);});
      const saved=rows.some(org=>String(org.id)===orgId)?orgId:String(rows[0].id);
      orgId=saved;select.value=saved;$('orgId').value=saved;localStorage.setItem('darb_org',saved);
      await loadVehicles();connectDarbRealtime();startAlertPolling();
      return true;
    }catch(error){
      select.innerHTML='<option value="">تعذر تحميل المؤسسات</option>';
      $('settingsMessage').textContent='تعذر تحميل المؤسسات تلقائياً: '+error.message;
      return false;
    }
  }
  async function selectOrganizationFromList(){
    const selected=$('orgSelect')?.value||'';
    if(!selected||selected===orgId)return;
    orgId=selected;$('orgId').value=selected;localStorage.setItem('darb_org',selected);
    try{await loadVehicles();connectDarbRealtime();startAlertPolling();$('settingsMessage').textContent='تم اختيار المؤسسة وتحديث المركبات.';}
    catch(error){$('settingsMessage').textContent='تعذر تحميل المركبات: '+error.message;}
  }
  async function loadVehicles(){
    if(!token||!orgId)return;
    const data=await api(`/organizations/${encodeURIComponent(orgId)}/vehicles`);
    const list=Array.isArray(data)?data:(Array.isArray(data.data)?data.data:(data.items||data.vehicles||[]));
    const base=list.map(v=>({id:v.id,name:v.displayName||v.display_name||'مركبة',plate:v.registrationNumber||v.registration_number||'—',driver:v.driverName||v.driver_name||'—',status:'offline',updated:'لا تتوفر إحداثيات بعد',lat:null,lng:null}));
    let batchRows=null;
    try{batchRows=await fetchAllLatestLocations(orgId);}catch(error){batchRows=null;}
    if(batchRows!==null){
      const byVehicle=new Map(batchRows.map(row=>[String(row.vehicle_id),row.location]));
      vehicles=base.map(v=>applyLatestLocation(v,byVehicle.get(String(v.id))));
    }else{
      vehicles=await Promise.all(base.map(async v=>{try{return applyLatestLocation(v,await api(`/tracking/vehicles/${encodeURIComponent(v.id)}/latest`));}catch{return v;}}));
    }
    renderVehicles();updateStats();drawMarkers();
  }
  function openModal(id){$(id).classList.add('open');$(id).setAttribute('aria-hidden','false');}function closeModal(id){$(id).classList.remove('open');$(id).setAttribute('aria-hidden','true');}
  async function login(e){e.preventDefault();$('loginMessage').textContent='جارٍ تسجيل الدخول…';try{const identifier=$('identifier').value.trim();const data=await api('/auth/login',{method:'POST',body:JSON.stringify({identifier,password:$('password').value})});token=data.accessToken;refreshToken=data.refreshToken;accountLabel=identifier;sessionStorage.setItem('darb_account_label',accountLabel);sessionStorage.setItem('darb_access',token);sessionStorage.setItem('darb_refresh',refreshToken);setConnection(true);closeModal('loginModal');const loadedOrgs=await loadOrganizations();if(!loadedOrgs&&orgId){await loadVehicles();connectDarbRealtime();startAlertPolling();}else if(!loadedOrgs){startAlertPolling();} $('loginForm').reset();}catch(err){$('loginMessage').textContent=err.message;}}
  function switchAuthMode(mode){
    const signup=mode==='signup';
    $('loginForm').style.display=signup?'none':'block';
    $('signupForm').style.display=signup?'block':'none';
    $('loginTitle').textContent=signup?'إنشاء حساب جديد في دَرْب':'تسجيل الدخول إلى دَرْب';
    $('authIntro').textContent=signup?'أنشئ حساباً باستخدام بريدك الإلكتروني.':'سجّل الدخول أو أنشئ حساباً جديداً للبدء.';
    if(signup)$('signupMessage').textContent='';else $('loginMessage').textContent='';
  }
  async function signup(e){
    e.preventDefault();
    const email=$('signupEmail').value.trim().toLowerCase(),password=$('signupPassword').value,confirmPassword=$('signupConfirm').value;
    const msg=$('signupMessage');msg.textContent='جارٍ إنشاء الحساب…';
    if(password!==confirmPassword){msg.textContent='كلمتا المرور غير متطابقتين.';return;}
    if(password.length<8){msg.textContent='كلمة المرور يجب أن تكون 8 أحرف على الأقل.';return;}
    try{
      const data=await api('/auth/signup',{method:'POST',body:JSON.stringify({email,password})});
      if(data.accessToken&&data.refreshToken){
        token=data.accessToken;refreshToken=data.refreshToken;accountLabel=email;
        sessionStorage.setItem('darb_account_label',accountLabel);sessionStorage.setItem('darb_access',token);sessionStorage.setItem('darb_refresh',refreshToken);
        setConnection(true);closeModal('loginModal');$('signupForm').reset();
        const loaded=await loadOrganizations();if(!loaded&&orgId){await loadVehicles();connectDarbRealtime();startAlertPolling();}else if(!loaded){startAlertPolling();}
        return;
      }
      msg.textContent=data.message||'تم إنشاء الحساب. تحقق من بريدك لتأكيد الحساب.';
      $('identifier').value=email;switchAuthMode('login');$('loginMessage').textContent='تحقق من بريدك الإلكتروني لتأكيد الحساب، ثم سجّل الدخول.';
      $('signupForm').reset();
    }catch(error){msg.textContent=error.message||'تعذر إنشاء الحساب. حاول مرة أخرى.';}
  }
  async function logout(){try{if(token&&refreshToken)await api('/auth/logout',{method:'POST',body:JSON.stringify({refreshToken})});}catch(error){console.warn('Server logout did not complete; clearing local session.',error);}if(alertPollTimer){clearInterval(alertPollTimer);alertPollTimer=null;}alertKnownIds.clear();alertBaselineReady=false;if (darbSocket) {
  darbSocket.disconnect();
  darbSocket = null;
}stopLiveLocationPolling();token='';refreshToken='';accountLabel='';alertCount=0;sessionStorage.removeItem('darb_account_label');sessionStorage.removeItem('darb_access');sessionStorage.removeItem('darb_refresh');vehicles=[...demoVehicles];renderVehicles();updateStats();drawMarkers();setConnection(false);}
  async function createOrganization(){
    const name=$('orgName').value.trim();
    const msg=$('settingsMessage');
    if(!token){msg.textContent='سجّل الدخول أولاً لإنشاء مؤسسة.';return;}
    if(!name){msg.textContent='أدخل اسم المؤسسة.';return;}
    try{
      const result=await api('/organizations',{method:'POST',body:JSON.stringify({name})});
      if(!result||!result.id)throw new Error('لم يُرجع الخادم معرّف المؤسسة.');
      orgId=result.id;
      localStorage.setItem('darb_org',orgId);
      $('orgId').value=orgId;
      msg.textContent='تم إنشاء المؤسسة وربط حسابك بها بنجاح.';
      await loadOrganizations();
      connectDarbRealtime();
      startAlertPolling();
    }catch(error){msg.textContent='تعذر إنشاء المؤسسة: '+error.message;}
  }
  function toggleDeviceProfileFields(){
    const protocol=$('deviceProtocol')?.value||'json';
    if($('deviceImeiField'))$('deviceImeiField').hidden=protocol==='json';
    if($('deviceTimezoneField'))$('deviceTimezoneField').hidden=protocol!=='gt06';
  }
  async function loadGpsDevices(){
    const vehicleId=$('deviceVehicle')?.value;
    const rows=$('gpsDeviceRows');
    if(!rows)return;
    if(!token||!vehicleId){rows.innerHTML='<tr><td colspan="7">اختر مركبة بعد تسجيل الدخول.</td></tr>';return;}
    rows.innerHTML='<tr><td colspan="7">جارٍ تحميل الأجهزة…</td></tr>';
    try{
      const data=await api('/tracking/devices/vehicle/'+encodeURIComponent(vehicleId));
      const deviceList=Array.isArray(data)?data:(Array.isArray(data?.data)?data.data:[]);
      const devices=deviceList.filter(d=>d.device_type==='gps_tracker');
      if(!devices.length){rows.innerHTML='<tr><td colspan="7">لا توجد أجهزة GPS مستقلة مرتبطة بهذه المركبة.</td></tr>';return;}
      const labels={json:'JSON / HTTP',gt06:'GT06',nmea:'NMEA'};
      rows.innerHTML=devices.map(d=>'<tr><td>'+escapeHtml(d.label||'جهاز GPS')+'</td><td>'+escapeHtml(labels[d.protocol]||d.protocol||'—')+'</td><td>'+escapeHtml(d.imei||'—')+'</td><td>'+escapeHtml(d.model||'—')+'</td><td>'+escapeHtml(d.status==='active'?'نشط':'ملغي')+'</td><td>'+escapeHtml(d.last_seen_at?formatDateTime(d.last_seen_at):'لم يتصل بعد')+'</td><td>'+(d.status==='active'?'<button type="button" class="outline-btn" data-rotate-device="'+escapeHtml(d.id)+'">تدوير الرمز</button> <button type="button" class="outline-btn" data-revoke-device="'+escapeHtml(d.id)+'">إلغاء الجهاز</button>':'—')+'</td></tr>').join('');
    }catch(error){rows.innerHTML='<tr><td colspan="7">تعذر تحميل الأجهزة: '+escapeHtml(error.message)+'</td></tr>';}
  }
  async function rotateGpsDeviceCredential(deviceId){
    if(!token||!deviceId)return;
    if(!window.confirm('سيُلغى الرمز الحالي فوراً. هل تريد إصدار رمز جديد لهذا الجهاز؟ يجب تحديث إعدادات الجهاز بالرمز الجديد.'))return;
    const msg=$('deviceMessage');
    $('deviceCredential').value='';
    try{
      const result=await api('/tracking/devices/gps/'+encodeURIComponent(deviceId)+'/rotate-credential',{method:'POST'});
      $('deviceCredential').value=result.credential||'';
      msg.textContent='تم تدوير الرمز. الرمز السابق لم يعد صالحاً؛ حدّث الجهاز واحفظ الرمز الجديد الآن.';
      await loadGpsDevices();
    }catch(error){msg.textContent='تعذر تدوير الرمز: '+error.message;}
  }

  async function revokeGpsDevice(deviceId){
    if(!token||!deviceId)return;
    if(!window.confirm('هل تريد إلغاء اعتماد هذا الجهاز؟ لن يتمكن من إرسال مواقع جديدة بعد الإلغاء.'))return;
    const msg=$('deviceMessage');
    try{
      await api('/tracking/devices/gps/'+encodeURIComponent(deviceId)+'/revoke',{method:'POST'});
      msg.textContent='تم إلغاء اعتماد الجهاز بنجاح.';
      await loadGpsDevices();
    }catch(error){msg.textContent='تعذر إلغاء الجهاز: '+error.message;}
  }

  async function enrollGpsDevice(){
    const vehicleId=$('deviceVehicle').value;
    const msg=$('deviceMessage');
    $('deviceCredential').value='';
    if(!token){msg.textContent='سجّل الدخول أولاً.';return;}
    if(!vehicleId){msg.textContent='اختر مركبة أولاً.';return;}
    const protocol=$('deviceProtocol').value;
    const imei=$('deviceImei').value.trim();
    const model=$('deviceModel').value.trim();
    const payload={vehicleId,label:$('deviceLabel').value.trim()||undefined,protocol,model:model||undefined};
    if(protocol!=='json'){
      if(!/^[0-9]{8,20}$/.test(imei)){msg.textContent='أدخل IMEI أو معرفاً رقمياً من 8 إلى 20 رقماً.';return;}
      payload.imei=imei;
    }
    if(protocol==='gt06'){
      const offset=$('deviceTimezone').value;
      if(offset===''||!Number.isInteger(Number(offset))||Number(offset)<-840||Number(offset)>840){msg.textContent='أدخل فرق توقيت صحيحاً بين -840 و840 دقيقة.';return;}
      payload.timezoneOffsetMinutes=Number(offset);
    }
    try{
      const result=await api('/tracking/devices/gps',{method:'POST',body:JSON.stringify(payload)});
      $('deviceCredential').value=result.credential||'';
      msg.textContent='تم تسجيل الجهاز. احفظ الرمز الآن؛ لن يظهر مرة أخرى.';
      await loadGpsDevices();
    }catch(error){msg.textContent='تعذر تسجيل الجهاز: '+error.message;}
  }
  async function addVehicle(e){e.preventDefault();const msg=$('vehicleMessage');msg.textContent='';if(!token){msg.textContent='سجّل الدخول أولاً لإضافة مركبة.';openModal('loginModal');return;}if(!orgId){msg.textContent='جارٍ التحقق من المؤسسات المرتبطة بحسابك…';const loaded=await loadOrganizations();if(!loaded){msg.textContent='تعذر تحميل المؤسسات. انتقل إلى الإعدادات وافحص الاتصال ثم أعد المحاولة.';return;}if(!orgId){closeModal('vehicleModal');showPage('settings');$('settingsMessage').textContent='لا توجد مؤسسة مرتبطة بحسابك. أدخل اسم المؤسسة وأنشئها أولاً، ثم أضف المركبة.';$('orgName')?.focus();return;}}try{await api(`/organizations/${encodeURIComponent(orgId)}/vehicles`,{method:'POST',body:JSON.stringify({displayName:$('vehicleName').value.trim(),registrationNumber:$('vehiclePlate').value.trim()})});msg.textContent='تمت إضافة المركبة بنجاح.';await loadVehicles();setTimeout(()=>closeModal('vehicleModal'),700);}catch(err){msg.textContent='تعذر إضافة المركبة: '+err.message;}}
  function localDateTimeValue(date){
    const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);
    return local.toISOString().slice(0,16);
  }
  function formatDateTime(value){
    const date=new Date(value);
    return Number.isNaN(date.getTime())?'—':date.toLocaleString('ar-JO');
  }
  function formatDistance(meters){
    const value=Number(meters||0);
    return value>=1000?`${(value/1000).toFixed(2)} كم`:`${Math.round(value)} م`;
  }
  function formatDuration(seconds){
    const total=Math.max(0,Math.floor(Number(seconds||0)/60));
    const hours=Math.floor(total/60), minutes=total%60;
    return hours?`${hours} س ${minutes} د`:`${minutes} دقيقة`;
  }
  async function loadTrips(){
    const message=$('tripMessage');
    if(!token){message.textContent='سجّل الدخول أولاً لعرض سجل مركباتك.';openModal('loginModal');return;}
    const vehicleId=$('tripVehicle').value;
    if(!vehicleId){message.textContent='اختر مركبة مسجلة أولاً.';return;}
    const fromValue=$('tripFrom').value, toValue=$('tripTo').value;
    if(!fromValue||!toValue){message.textContent='حدد تاريخ البداية والنهاية.';return;}
    const fromDate=new Date(fromValue), toDate=new Date(toValue);
    if(!Number.isFinite(fromDate.getTime())||!Number.isFinite(toDate.getTime())||fromDate>=toDate){message.textContent='الفترة الزمنية غير صحيحة.';return;}
    if(toDate-fromDate>31*86400000){message.textContent='اختر فترة لا تتجاوز 31 يوماً.';return;}
    const from=fromDate.toISOString(), to=toDate.toISOString();
    const query=`from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    message.textContent='جارٍ تحميل الرحلات والتوقفات…';
    $('tripRows').innerHTML='<tr><td colspan="5">جارٍ التحميل…</td></tr>';
    $('stopRows').innerHTML='<tr><td colspan="4">جارٍ التحميل…</td></tr>';
    try{
      const [tripsResponse,stopsResponse]=await Promise.all([
        api(`/tracking/vehicles/${encodeURIComponent(vehicleId)}/trips?${query}&limit=100`),
        api(`/tracking/vehicles/${encodeURIComponent(vehicleId)}/stops?${query}&limit=500`)
      ]);
      const trips=Array.isArray(tripsResponse)?tripsResponse:(Array.isArray(tripsResponse?.data)?tripsResponse.data:[]);
      const stops=Array.isArray(stopsResponse)?stopsResponse:(Array.isArray(stopsResponse?.data)?stopsResponse.data:[]);
      $('tripRows').innerHTML=trips.length?trips.map(trip=>`<tr><td>${escapeHtml(formatDateTime(trip.start_at))}</td><td>${escapeHtml(formatDateTime(trip.end_at))}</td><td>${escapeHtml(formatDistance(trip.distance_meters))}</td><td>${Number(trip.points_count)||0}</td><td><button class="outline-btn trip-route-btn" type="button" data-from="${escapeHtml(trip.start_at)}" data-to="${escapeHtml(trip.end_at)}">عرض المسار</button></td></tr>`).join(''):'<tr><td colspan="5">لا توجد رحلات مسجلة خلال الفترة المحددة.</td></tr>';
      $('stopRows').innerHTML=stops.length?stops.map(stop=>`<tr><td>${escapeHtml(formatDateTime(stop.start_at))}</td><td>${escapeHtml(formatDuration(stop.duration_seconds))}</td><td>${Number(stop.points_count)||0}</td><td dir="ltr">${Number(stop.latitude).toFixed(5)}, ${Number(stop.longitude).toFixed(5)}</td></tr>`).join(''):'<tr><td colspan="4">لا توجد توقفات طويلة خلال الفترة المحددة.</td></tr>';
      message.textContent=`تم تحميل ${trips.length} رحلة و${stops.length} توقف.`;
    }catch(error){
      message.textContent='تعذر تحميل السجل: '+error.message;
      $('tripRows').innerHTML='<tr><td colspan="5">تعذر تحميل الرحلات.</td></tr>';
      $('stopRows').innerHTML='<tr><td colspan="4">تعذر تحميل التوقفات.</td></tr>';
    }
  }
  async function viewTripRoute(from,to){
    const vehicleId=$('tripVehicle').value;
    if(!vehicleId)return;
    try{
      const points=await api(`/tracking/vehicles/${encodeURIComponent(vehicleId)}/trip-route?from=${encodeURIComponent(new Date(from).toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}`);
      const coordinates=points.map(point=>[Number(point.latitude),Number(point.longitude)]).filter(point=>Number.isFinite(point[0])&&Number.isFinite(point[1]));
      if(coordinates.length<2){$('tripMessage').textContent='لا توجد نقاط كافية لرسم هذا المسار.';return;}
      showPage('map');
      setTimeout(()=>{
        if(!window.L||!mapB)return;
        if(routeLayer)mapB.removeLayer(routeLayer);
        routeMarkers.forEach(marker=>mapB.removeLayer(marker));
        routeMarkers=[];
        routeLayer=L.polyline(coordinates,{color:'#1769aa',weight:5,opacity:.9}).addTo(mapB);
        routeMarkers.push(L.circleMarker(coordinates[0],{radius:7,color:'#fff',weight:2,fillColor:'#159b70',fillOpacity:1}).addTo(mapB).bindPopup('بداية الرحلة'));
        routeMarkers.push(L.circleMarker(coordinates[coordinates.length-1],{radius:7,color:'#fff',weight:2,fillColor:'#d34b4b',fillOpacity:1}).addTo(mapB).bindPopup('نهاية الرحلة'));
        mapB.invalidateSize();
        mapB.fitBounds(routeLayer.getBounds(),{padding:[24,24]});
      },150);
    }catch(error){$('tripMessage').textContent='تعذر عرض المسار: '+error.message;}
  }
  const alertTypeText={speed_limit:'تجاوز السرعة',geofence_enter:'دخول نطاق جغرافي',geofence_exit:'خروج من نطاق جغرافي',device_offline:'الجهاز غير متصل',tamper:'عبث بالجهاز'};
  const alertStatusText={open:'مفتوح',acknowledged:'تمت المراجعة',resolved:'مغلق'};
  async function loadAlerts(){
    if(!token){$('alertRows').innerHTML='<tr><td colspan="6">سجّل الدخول لعرض التنبيهات.</td></tr>';return;}
    $('alertMessage').textContent='جارٍ تحميل التنبيهات…';
    const status=$('alertStatusFilter').value;
    const [alerts,openAlerts,rules]=await Promise.all([api('/alerts?limit=200'+(status?'&status='+encodeURIComponent(status):'')),api('/alerts?status=open&limit=200'),api('/alerts/rules')]);
    alertCount=openAlerts.length;updateStats();
    alerts.forEach(a=>alertKnownIds.add(String(a.id)));alertBaselineReady=true;
    $('alertRows').innerHTML=alerts.length?alerts.map(a=>'<tr><td dir="ltr">'+escapeHtml(new Date(a.occurred_at).toLocaleString('ar-JO'))+'</td><td>'+escapeHtml(a.vehicle_name||'—')+'</td><td>'+escapeHtml(alertTypeText[a.alert_type]||a.alert_type)+'</td><td>'+escapeHtml(a.message)+'</td><td><span class="status '+(a.status==='open'?'offline':'stopped')+'">'+escapeHtml(alertStatusText[a.status]||a.status)+'</span></td><td>'+(a.status==='open'?'<button class="outline-btn alert-ack-btn" data-action="acknowledge" data-id="'+escapeHtml(a.id)+'">تأكيد المراجعة</button>':'')+(a.status!=='resolved'?'<button class="outline-btn alert-ack-btn" data-action="resolve" data-id="'+escapeHtml(a.id)+'">إغلاق</button>':'—')+'</td></tr>').join(''):'<tr><td colspan="6">لا توجد تنبيهات ضمن هذا المرشح.</td></tr>';
    $('alertRuleRows').innerHTML=rules.length?rules.map(r=>'<tr><td>'+escapeHtml(r.name)+'</td><td>'+escapeHtml(r.vehicle_name||'—')+'</td><td>'+ (r.rule_type==='speed_limit'?'حد السرعة':'نطاق جغرافي')+'</td><td>'+ (r.rule_type==='speed_limit'?escapeHtml(r.config.limitKmh)+' كم/س':escapeHtml(r.config.radiusMeters)+' متر')+'</td><td>'+ (r.enabled?'مفعّلة':'متوقفة')+'</td></tr>').join(''):'<tr><td colspan="5">لا توجد قواعد بعد.</td></tr>';
    const options='<option value="">اختر المركبة</option>'+vehicles.filter(v=>v.id&&!String(v.id).startsWith('demo-')).map(v=>'<option value="'+escapeHtml(v.id)+'">'+escapeHtml(v.name)+' — '+escapeHtml(v.plate)+'</option>').join('');
    $('alertVehicle').innerHTML=options;
    $('alertMessage').textContent='تم تحميل '+alerts.length+' تنبيه و'+rules.length+' قاعدة.';
  }

  async function pollAlertUpdates(){
    if(!token||alertPollBusy||document.visibilityState==='hidden')return;
    alertPollBusy=true;
    try{
      const openAlerts=await api('/alerts?status=open&limit=50');
      alertCount=openAlerts.length;updateStats();
      if(!alertBaselineReady){
        openAlerts.forEach(a=>alertKnownIds.add(String(a.id)));
        alertBaselineReady=true;
      }else{
        const fresh=openAlerts.filter(a=>!alertKnownIds.has(String(a.id)));
        fresh.forEach(a=>{
          alertKnownIds.add(String(a.id));
          if(localStorage.getItem('darb_notifications')==='true'&&'Notification' in window&&Notification.permission==='granted'){
            const notice=new Notification('دَرْب GPS — '+(a.title||'تنبيه جديد'),{
              body:(a.vehicle_name? a.vehicle_name+' — ':'')+(a.message||'يوجد تنبيه جديد'),
              tag:'darb-alert-'+a.id,
              icon:'https://darb-gps-web.onrender.com/favicon.ico'
            });
            notice.onclick=()=>{window.focus();showPage('alerts');notice.close();};
          }
        });
        if(fresh.length&&$('page-alerts').classList.contains('active'))await loadAlerts();
      }
    }catch(error){console.warn('DARB alert polling failed:',error.message);}
    finally{alertPollBusy=false;}
  }
  function startAlertPolling(){
    if(alertPollTimer)clearInterval(alertPollTimer);
    alertBaselineReady=false;alertKnownIds.clear();
    if(!token)return;
    pollAlertUpdates();
    alertPollTimer=setInterval(pollAlertUpdates,30000);
  }
  async function enableAlertNotifications(){
    const msg=$('notificationMessage');
    if(!('Notification' in window)){msg.textContent='هذا المتصفح لا يدعم إشعارات سطح المكتب.';return;}
    try{
      const permission=await Notification.requestPermission();
      if(permission==='granted'){
        localStorage.setItem('darb_notifications','true');
        msg.textContent='تم تفعيل إشعارات التنبيهات على هذا المتصفح.';
        new Notification('دَرْب GPS',{body:'ستصلك إشعارات عند ورود تنبيه جديد.'});
      }else{
        localStorage.removeItem('darb_notifications');
        msg.textContent=permission==='denied'?'تم حظر الإشعارات من إعدادات المتصفح.':'لم يتم منح إذن الإشعارات.';
      }
    }catch(error){msg.textContent='تعذر تفعيل الإشعارات: '+error.message;}
  }
  async function createAlertRule(e){
    e.preventDefault();const msg=$('alertRuleMessage');msg.textContent='جارٍ حفظ القاعدة…';
    const type=$('alertRuleType').value,vehicleId=$('alertVehicle').value,name=$('alertRuleName').value.trim();
    if(!vehicleId){msg.textContent='اختر مركبة أولاً.';return;}
    let config={};
    if(type==='speed_limit')config={limitKmh:Number($('alertSpeedLimit').value)};
    else config={latitude:Number($('geofenceLat').value),longitude:Number($('geofenceLng').value),radiusMeters:Number($('geofenceRadius').value)};
    try{await api('/alerts/rules',{method:'POST',body:JSON.stringify({vehicleId,type,name,config})});$('alertRuleForm').reset();$('alertRuleType').value='speed_limit';toggleAlertRuleFields();msg.textContent='تم حفظ القاعدة بنجاح.';await loadAlerts();}
    catch(error){msg.textContent='تعذر حفظ القاعدة: '+error.message;}
  }
  function toggleAlertRuleFields(){const geo=$('alertRuleType').value==='geofence';$('geofenceRuleFields').hidden=!geo;$('speedRuleFields').hidden=geo;}
  async function testConnection(){const msg=$('settingsMessage');msg.textContent='جارٍ فحص الاتصال…';try{const base=$('apiBase').value.trim().replace(/\/$/,'');if(!base)throw new Error('أدخل عنوان الخادم.');const res=await fetch(`${base}/health/live`);if(!res.ok)throw new Error(`الخادم أعاد ${res.status}`);msg.textContent='نجح الاتصال بالخادم.';}catch(e){msg.textContent=`تعذر الاتصال: ${e.message}`;}}
  function bind(){document.querySelectorAll('[data-view]').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();showPage(a.dataset.view);}));$('menuBtn').addEventListener('click',()=>$('sidebar').classList.toggle('open'));$('loginBtn').addEventListener('click',()=>openModal('loginModal'));$('noticeLogin').addEventListener('click',()=>openModal('loginModal'));if($('tripsLogin'))$('tripsLogin').addEventListener('click',()=>openModal('loginModal'));$('closeLogin').addEventListener('click',()=>closeModal('loginModal'));$('closeVehicle').addEventListener('click',()=>closeModal('vehicleModal'));$('loginForm').addEventListener('submit',login);$('signupForm').addEventListener('submit',signup);$('showSignup').addEventListener('click',()=>switchAuthMode('signup'));$('showLogin').addEventListener('click',()=>switchAuthMode('login'));$('vehicleForm').addEventListener('submit',addVehicle);$('logoutBtn').addEventListener('click',logout);$('enrollDeviceBtn').addEventListener('click',enrollGpsDevice);$('deviceProtocol').addEventListener('change',toggleDeviceProfileFields);$('deviceVehicle').addEventListener('change',loadGpsDevices);$('refreshGpsDevices').addEventListener('click',loadGpsDevices);$('gpsDeviceRows').addEventListener('click',event=>{const rotate=event.target.closest('[data-rotate-device]');if(rotate){rotateGpsDeviceCredential(rotate.dataset.rotateDevice);return;}const revoke=event.target.closest('[data-revoke-device]');if(revoke)revokeGpsDevice(revoke.dataset.revokeDevice);});toggleDeviceProfileFields();$('copyDeviceCredential').addEventListener('click',async()=>{const value=$('deviceCredential').value;if(!value){$('deviceMessage').textContent='لا يوجد رمز لنسخه.';return;}try{await navigator.clipboard.writeText(value);$('deviceMessage').textContent='تم نسخ الرمز.';}catch{$('deviceMessage').textContent='تعذر النسخ؛ حدد الرمز وانسخه يدوياً.';}});$('addVehicleBtn').addEventListener('click',()=>openModal('vehicleModal'));$('vehiclesAddBtn').addEventListener('click',()=>openModal('vehicleModal'));$('createOrgBtn').addEventListener('click',createOrganization);$('orgSelect').addEventListener('change',selectOrganizationFromList);$('refreshOrganizations').addEventListener('click',()=>loadOrganizations().then(ok=>{if(!ok)$('settingsMessage').textContent='تعذر تحميل المؤسسات؛ تحقق من الاتصال وتسجيل الدخول.';}));$('saveSettings').addEventListener('click',()=>{apiBase=$('apiBase').value.trim().replace(/\/$/,'');orgId=$('orgId').value.trim();localStorage.setItem('darb_api',apiBase);localStorage.setItem('darb_org',orgId);$('settingsMessage').textContent='تم حفظ الإعدادات على هذا المتصفح.';});$('testConnection').addEventListener('click',testConnection);$('loadTripsBtn').addEventListener('click',loadTrips);$('refreshAlertsBtn').addEventListener('click',()=>loadAlerts().catch(e=>$('alertMessage').textContent='تعذر التحديث: '+e.message));$('enableNotificationsBtn').addEventListener('click',enableAlertNotifications);$('alertStatusFilter').addEventListener('change',()=>loadAlerts().catch(e=>$('alertMessage').textContent='تعذر التحديث: '+e.message));$('alertRuleForm').addEventListener('submit',createAlertRule);$('alertRuleType').addEventListener('change',toggleAlertRuleFields);$('alertRows').addEventListener('click',async e=>{const btn=e.target.closest('.alert-ack-btn');if(!btn)return;btn.disabled=true;try{await api('/alerts/'+encodeURIComponent(btn.dataset.id)+'/'+(btn.dataset.action==='resolve'?'resolve':'acknowledge'),{method:'PATCH'});await loadAlerts();}catch(error){$('alertMessage').textContent='تعذر تأكيد التنبيه: '+error.message;btn.disabled=false;}});$('tripRows').addEventListener('click',e=>{const button=e.target.closest('.trip-route-btn');if(button)viewTripRoute(button.dataset.from,button.dataset.to);});$('refreshBtn').addEventListener('click',async()=>{try{await loadVehicles();$('refreshBtn').textContent='✓ تم التحديث';}catch(e){$('refreshBtn').textContent='تعذر التحديث';}setTimeout(()=>$('refreshBtn').textContent='↻ تحديث البيانات',1800);});$('vehicleSearch').addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase();$('allVehicleRows').innerHTML=vehicles.filter(v=>`${v.name} ${v.plate}`.toLowerCase().includes(q)).map(vehicleRow).join('');});$('locateMe').addEventListener('click',()=>{if(!navigator.geolocation)return alert('المتصفح لا يدعم تحديد الموقع.');navigator.geolocation.getCurrentPosition(p=>mapB?.setView([p.coords.latitude,p.coords.longitude],14),()=>alert('تعذر الوصول إلى موقعك. تحقق من صلاحية الموقع.'));});$('langBtn').addEventListener('click',()=>{alert('English interface is planned for the next web release. The current release is Arabic RTL.');});['loginModal','vehicleModal'].forEach(id=>$(id).addEventListener('click',e=>{if(e.target.id===id)closeModal(id);}));}
  function start(){mapA=initMap('overviewMap');mapB=initMap('fullMap');const now=new Date();$('tripTo').value=localDateTimeValue(now);$('tripFrom').value=localDateTimeValue(new Date(now.getTime()-7*86400000));renderVehicles();updateStats();drawMarkers();bind();toggleAlertRuleFields();$('apiBase').value=apiBase;$('orgId').value=orgId;setConnection(Boolean(token));if(token){loadOrganizations().then(ok=>{if(!ok&&orgId){loadVehicles().then(()=>{connectDarbRealtime();startAlertPolling();}).catch(e=>{console.warn(e);setConnection(false);});}else if(!ok){startAlertPolling();}}).catch(e=>{console.warn(e);if(orgId)loadVehicles().then(()=>connectDarbRealtime()).catch(()=>{});else startAlertPolling();});}else{vehicles=[];renderVehicles();updateStats();drawMarkers();}}
  // DARB GPS - Realtime connection
let darbSocket = null;

function stopLiveLocationPolling() {
  if (liveLocationPollTimer) {
    clearInterval(liveLocationPollTimer);
    liveLocationPollTimer = null;
  }
}
function startLiveLocationPolling() {
  if (!token || liveLocationPollTimer || document.visibilityState === 'hidden') return;
  // REST fallback uses one request per tracked vehicle; 60s keeps Free-plan usage bounded.
  liveLocationPollTimer = setInterval(pollLatestLocations, 60000);
}
async function pollLatestLocations() {
  if (!token || liveLocationPollBusy) return;
  const tracked = vehicles.filter(v => v.id && !String(v.id).startsWith('demo-'));
  if (!tracked.length) return;
  liveLocationPollBusy = true;
  try {
    let changed = false;
    const isFreeWorkerApi = (() => { try { return new URL(apiBase).hostname.startsWith('darb-gps-free-api'); } catch { return false; } })();
    if (isFreeWorkerApi && orgId) {
      try {
        const rows = await fetchAllLatestLocations(orgId);
        const byVehicle = new Map(rows.map(row => [String(row.vehicle_id), row.location]));
        tracked.forEach(v => {
          const next = applyLatestLocation(v, byVehicle.get(String(v.id)));
          if (next !== v) { Object.assign(v, next); changed = true; }
        });
      } catch (batchError) {
        console.warn('DARB: batch location polling unavailable; falling back to per-vehicle requests', batchError.message);
        const results = await Promise.allSettled(tracked.map(v => api(`/tracking/vehicles/${encodeURIComponent(v.id)}/latest`)));
        results.forEach((result,index) => {
          if(result.status!=='fulfilled')return;
          const next=applyLatestLocation(tracked[index],result.value);
          if(next!==tracked[index]){Object.assign(tracked[index],next);changed=true;}
        });
      }
    } else {
      const results = await Promise.allSettled(tracked.map(v => api(`/tracking/vehicles/${encodeURIComponent(v.id)}/latest`)));
      results.forEach((result,index) => {
        if(result.status!=='fulfilled')return;
        const next=applyLatestLocation(tracked[index],result.value);
        if(next!==tracked[index]){Object.assign(tracked[index],next);changed=true;}
      });
    }
    if (changed) {
      renderVehicles();
      updateStats();
      drawMarkers();
    }
  } catch (error) {
    console.warn('DARB: REST location polling failed', error.message);
  } finally {
    liveLocationPollBusy = false;
  }
}
function connectDarbRealtime() {
  const isFreeWorkerApi = (() => {
    try { return new URL(apiBase).hostname.startsWith('darb-gps-free-api'); }
    catch { return false; }
  })();
  if (isFreeWorkerApi || !window.io || !apiBase || !token) {
    if (darbSocket) {
      darbSocket.disconnect();
      darbSocket = null;
    }
    console.info('DARB: Socket.IO unavailable on the selected API; using REST location polling');
    startLiveLocationPolling();
    return;
  }

  if (darbSocket) {
    darbSocket.disconnect();
  }

  const socketBase = apiBase.replace(/\/api\/v1\/?$/, '');

  darbSocket = window.io(socketBase + '/tracking', {
    transports: ['websocket'],
    auth: { token }
  });

  darbSocket.on('connect', () => {
    console.log('DARB: Live tracking connected');
    stopLiveLocationPolling();
    vehicles
  .filter(v => v.id && !String(v.id).startsWith('demo-'))
  .forEach(v => {
    darbSocket.emit('vehicle.join', {
      vehicleId: v.id
    });
  });
  });

  darbSocket.on('vehicle.location.updated', event => {
    if (!event || !event.vehicleId) return;

    const vehicle = vehicles.find(
      v => String(v.id) === String(event.vehicleId)
    );

    if (!vehicle) return;

    const lat = Number(event.latitude);
    const lng = Number(event.longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    vehicle.lat = lat;
    vehicle.lng = lng;
    vehicle.speed = Number(event.speedKmh || 0);
    vehicle.heading = Number(event.heading || 0);
    vehicle.status = vehicle.speed <= 3 ? 'stopped' : 'moving';
    vehicle.updated = 'الآن';

    renderVehicles();
    updateStats();
    drawMarkers();
  });

  darbSocket.on('disconnect', reason => {
    console.log('DARB: Live tracking disconnected', reason);
    startLiveLocationPolling();
    if(reason==='io server disconnect'&&refreshToken&&!socketRefreshInProgress){
      socketRefreshInProgress=true;
      refreshAccessToken()
        .then(()=>connectDarbRealtime())
        .catch(error=>console.warn('DARB: realtime session refresh failed',error.message))
        .finally(()=>{socketRefreshInProgress=false;});
    }
  });

  darbSocket.on('connect_error', error => {
    console.error('DARB realtime error:', error.message);
    startLiveLocationPolling();
  });
}
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'){
      pollAlertUpdates();
      if(token&&(!darbSocket||!darbSocket.connected)){
        startLiveLocationPolling();
        pollLatestLocations();
      }
    }else{
      stopLiveLocationPolling();
    }
  });
  document.addEventListener('DOMContentLoaded',start);
})();

// Staging refresh marker: account identity and organization-aware vehicle flow.
