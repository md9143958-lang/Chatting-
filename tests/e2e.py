"""Two-browser user flows against the built app + real PostgreSQL (Supabase services stubbed)."""
import os, subprocess, time, json, urllib.request
from playwright.sync_api import sync_playwright, expect

os.chdir(os.path.join(os.path.dirname(__file__), '..'))
def psql(q): return subprocess.run(['psql','-qtA','-h','127.0.0.1','-p','55432','-U','postgres','-c',q],capture_output=True,text=True,check=True).stdout.strip()
subprocess.run(['sh','tests/db.sh'],check=True)
psql('update app_config set rematch_cooldown_seconds = 0')
subprocess.run(['node','scripts/build.mjs'],check=True,env={**os.environ,'OUT_DIR':'dist-test','SUPABASE_ALIAS':'tests/supabase-shim.ts',
    'VITE_SUPABASE_URL':'http://localhost:4173','VITE_SUPABASE_ANON_KEY':'test','VITE_STUN_URLS':'stun:127.0.0.1:3478'})
server = subprocess.Popen(['bun','tests/server.ts'])
time.sleep(1.5)
BASE='http://localhost:4173'; results=[]; errors=[]
def check(name, fn):
    try:
        fn(); results.append(True); print('PASS', name, flush=True)
    except Exception as e:
        results.append(False); print('FAIL', name, '-', str(e).split('\n')[0][:200], flush=True)

with sync_playwright() as p:
    br = p.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-features=WebRtcHideLocalIpsWithMdns','--autoplay-policy=no-user-gesture-required'])
    def new():
        ctx = br.new_context(viewport={'width':390,'height':844}, permissions=['camera','microphone'])
        ctx.add_init_script("""window.__gum=0; window.__tracks=[]; const g=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia=async c=>{window.__gum++; const s=await g(c); window.__tracks.push(...s.getTracks()); return s};""")
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('dialog', lambda d: d.accept())
        pg.set_default_timeout(15000)
        return pg
    a, b = new(), new()
    btn = lambda pg, n: pg.get_by_role('button', name=n, exact=True)
    status = lambda pg, t: expect(pg.get_by_test_id('status')).to_have_text(t, timeout=20000)
    def go(pg, path):
        pg.evaluate("p=>{history.pushState(null,'',p);dispatchEvent(new PopStateEvent('popstate'))}", path)

    def landing():
        a.goto(BASE); expect(a.locator('h1')).to_have_text('Meet Someone New, Anywhere.')
        expect(a.get_by_role('link', name='Start Random Chat')).to_be_visible()
        a.screenshot(path='/tmp/sc-landing.png', full_page=True)
        a.get_by_role('link', name='Start Random Chat').click(); expect(a).to_have_url(BASE+'/chat')
    check('landing page and Start button', landing)
    def routes():
        for path in ['/','/chat','/voice','/video','/login','/profile','/settings','/safety','/privacy','/terms','/admin','/nope']:
            a.goto(BASE+path); expect(a.locator('main')).not_to_be_empty(); a.wait_for_timeout(200)
            assert a.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow on '+path
    check('all routes load without mobile overflow', routes)
    def bangla():
        a.goto(BASE); a.get_by_role('button', name='Menu').click(); a.locator('header select').select_option('bn')
        expect(a.locator('h1')).to_contain_text('নতুন'); a.reload(); expect(a.locator('h1')).to_contain_text('নতুন')
        a.get_by_role('button', name='মেনু').click(); a.locator('header select').select_option('en')
    check('Bangla switch persists', bangla)
    def friendly():
        x = new(); x.goto(BASE+'/profile#error=access_denied&error_code=otp_expired&error_description=x')
        expect(x.get_by_text('already used or has expired', exact=False)).to_be_visible()
    check('expired email link shows a clear message', friendly)
    def age(pg):
        pg.goto(BASE+'/chat'); pg.get_by_label('Date of birth').fill('1996-04-04'); pg.get_by_role('checkbox').check(); btn(pg,'Continue').click()
        expect(btn(pg,'Find a stranger')).to_be_visible()
    def underage():
        a.goto(BASE+'/chat'); a.get_by_label('Date of birth').fill('2015-01-01'); a.get_by_role('checkbox').check(); btn(a,'Continue').click()
        expect(a.get_by_role('alert')).to_contain_text('18 or older')
    check('under-18 blocked at the gate', underage)
    check('guest sign-in + age gate', lambda: (age(a), age(b)))
    def prefs():
        a.get_by_test_id('country').select_option('BD'); expect(a.get_by_text('Saved')).to_be_visible()
        b.get_by_test_id('country').select_option('JP'); expect(b.get_by_text('Saved')).to_be_visible()
    check('country preference saves', prefs)
    def match(x, y):
        btn(x,'Find a stranger').click(); status(x,'Searching for someone…'); btn(y,'Find a stranger').click()
        status(x,'Connected'); status(y,'Connected')
    def text():
        match(a,b)
        expect(a.get_by_text('Japan')).to_be_visible(); expect(a.get_by_text('Stranger is here', exact=False)).to_be_visible()
        a.get_by_placeholder('Type a message').type('hello'); expect(b.get_by_text('Stranger is typing…')).to_be_visible()
        btn(a,'Emoji').click(); btn(a,'👋').click(); btn(a,'Send').click()
        expect(b.get_by_test_id('messages')).to_contain_text('hello👋'); expect(b.get_by_test_id('messages').locator('time')).to_have_count(1)
        b.get_by_placeholder('Type a message').fill('<img src=x onerror=alert(1)>'); btn(b,'Send').click()
        expect(a.get_by_test_id('messages')).to_contain_text('<img src=x'); assert a.locator('[data-testid=messages] img').count()==0
        a.screenshot(path='/tmp/sc-chat.png')
    check('text: match, presence, typing, emoji, timestamps, safe rendering', text)
    def sizes():
        for w,h in [(320,568),(360,740),(360,360),(412,915),(412,480),(740,360),(1280,800)]:
            a.set_viewport_size({'width':w,'height':h}); a.wait_for_timeout(300)
            for el in (a.get_by_placeholder('Type a message'), btn(a,'Send'), btn(a,'Next Stranger')):
                box = el.bounding_box()
                if w < 768 or h <= 500:
                    assert box['x'] >= 0 and box['y'] >= 0 and box['x']+box['width'] <= w+1 and box['y']+box['height'] <= h+1, f'off screen at {w}x{h}: {box}'
            assert a.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'sideways scroll at {w}x{h}'
            assert a.get_by_placeholder('Type a message').bounding_box()['width'] >= 150, f'input too narrow at {w}x{h}'
            if (w,h) in [(320,568),(412,480)]: a.screenshot(path=f'/tmp/sc-{w}x{h}.png')
        a.set_viewport_size({'width':390,'height':844})
    check('chat fits small, large, landscape and keyboard-open screens', sizes)
    def filtered():
        a.get_by_placeholder('Type a message').fill('www.spam.example'); btn(a,'Send').click()
        expect(a.get_by_role('alert')).to_contain_text('Message blocked')
    check('text: filter shows an error', filtered)
    def nxt():
        btn(a,'Next Stranger').click(); status(a,'Searching for someone…'); status(b,'Chat ended.')
        btn(b,'Next Stranger').click(); status(a,'Connected'); status(b,'Connected')
        expect(a.get_by_test_id('messages').locator('time')).to_have_count(0)
    check('text: Next Stranger', nxt)
    check('text: End Chat', lambda: (btn(a,'End Chat').click(), status(a,'Chat ended.'), status(b,'Chat ended.')))
    def cancel():
        btn(a,'Next Stranger').click(); btn(a,'Cancel').click(); expect(btn(a,'Find a stranger')).to_be_visible(); assert psql('select count(*) from match_queue')=='0'
    check('text: cancel search leaves the queue', cancel)

    def call(mode, path):
        go(a,path); go(b,path)
        for pg in (a,b):
            expect(btn(pg,'Allow and continue')).to_be_visible()
        assert a.evaluate('__gum')==0 if mode=='voice' else True, 'media requested before consent'
        before=a.evaluate('__gum')
        a.wait_for_timeout(300); assert a.evaluate('__gum')==before
        btn(a,'Allow and continue').click(); btn(b,'Allow and continue').click()
        match(a,b)
    def inbound(pg, kind):
        return pg.evaluate(f"document.querySelector('{kind}[autoplay]:not([muted])')?.srcObject?.getTracks().length")
    def voice():
        call('voice','/voice')
        a.wait_for_function("document.querySelector('audio')?.srcObject?.getAudioTracks().length===1 && document.querySelector('audio').currentTime>0")
        btn(a,'Mute').click(); assert a.evaluate("__tracks.filter(t=>t.readyState==='live').every(t=>!t.enabled)")
        btn(a,'Unmute').click(); assert a.evaluate("__tracks.filter(t=>t.readyState==='live').every(t=>t.enabled)")
    check('voice: consent, WebRTC audio connects, mute/unmute', voice)
    check('voice: End Call', lambda: (btn(a,'End Call').click(), status(a,'Chat ended.'), status(b,'Chat ended.')))
    def leave_releases():
        go(a,'/safety'); a.wait_for_function("__tracks.every(t=>t.readyState==='ended')")
    check('leaving the page releases the microphone', leave_releases)
    def video():
        go(a,'/safety'); go(b,'/safety'); call('video','/video')
        rv = "document.querySelector('[data-testid=remote] video')"
        a.wait_for_function(rv+"?.videoWidth>0"); b.wait_for_function(rv+"?.videoWidth>0")
        assert a.evaluate(rv+".className.includes('blur') && "+rv+".muted"), 'remote video should start blurred and muted'
        btn(a,'Tap to show video').click(); assert a.evaluate("!"+rv+".className.includes('blur') && !"+rv+".muted")
        a.screenshot(path='/tmp/sc-video.png')
        btn(a,'Camera off').click(); assert a.evaluate("__tracks.filter(t=>t.kind==='video'&&t.readyState==='live').every(t=>!t.enabled)")
        btn(a,'Camera on').click(); btn(a,'Mute').click(); btn(a,'Unmute').click()
        expect(a.get_by_test_id('local')).to_be_visible()
    check('video: WebRTC connects both ways, blur, camera and mic controls', video)
    def vnext():
        btn(a,'Next Stranger').click(); status(b,'Chat ended.'); btn(b,'Next Stranger').click(); status(a,'Connected'); status(b,'Connected')
        a.wait_for_function("document.querySelector('[data-testid=remote] video')?.videoWidth>0")
    check('video: Next Stranger reconnects', vnext)
    def block():
        btn(a,'Block').click(); expect(a.get_by_text('Blocked.')).to_be_visible(); status(b,'Chat ended.')
        btn(a,'Next Stranger').click(); btn(b,'Next Stranger').click(); a.wait_for_timeout(5000)
        status(a,'Searching for someone…'); status(b,'Searching for someone…'); btn(a,'Cancel').click(); btn(b,'Cancel').click()
    check('block: ends call and prevents rematch', block)
    def settings():
        go(a,'/settings'); btn(a,'Unblock').click(); expect(a.get_by_text('You have not blocked anyone.')).to_be_visible()
        go(a,'/profile'); expect(a.get_by_text('Your ID')).to_be_visible(); expect(a.get_by_text('Bangladesh')).to_be_visible()
        go(a,'/login'); a.get_by_label('Email').fill('x@example.com'); btn(a,'Email me a sign-in link').click(); expect(a.get_by_text('Check your email')).to_be_visible()
    check('settings unblock, profile, login form', settings)
    def report():
        go(a,'/chat'); go(b,'/chat'); match(a,b)
        btn(a,'Report').click(); a.get_by_label('Reason').select_option('spam'); a.get_by_label('Details (optional)').fill('e2e'); btn(a,'Submit').click()
        expect(a.get_by_text('Report sent.', exact=False)).to_be_visible(); status(b,'Chat ended.')
        assert psql("select reason||details from reports")=='spame2e'
    check('report is stored and ends the chat', report)

    adm = new()
    def admin():
        adm.goto(BASE+'/admin'); expect(adm.get_by_text('403')).to_be_visible()
        age(adm); uid = json.loads(adm.evaluate("localStorage.getItem('test-session')"))['id']
        psql(f"insert into user_roles values ('{uid}','admin')")
        adm.evaluate("id=>localStorage.setItem('test-session',JSON.stringify({id,is_anonymous:false,email:'admin@test.local'}))", uid)
        adm.goto(BASE+'/admin'); expect(adm.get_by_test_id('Total users')).to_have_text(psql('select count(*) from profiles'))
        expect(adm.get_by_test_id('Open reports')).to_have_text('1')
        adm.screenshot(path='/tmp/sc-admin.png', full_page=True)
        btn(adm,'reports').click(); btn(adm,'Suspend user').click(); expect(adm.get_by_text('actioned', exact=False)).to_be_visible()
        b.reload(); expect(b.get_by_text('Your access is suspended', exact=False)).to_be_visible()
        btn(adm,'users').click(); btn(adm,'Lift suspension').click(); expect(btn(adm,'Lift suspension')).to_have_count(0)
        btn(adm,'logs').click(); expect(adm.get_by_text('report_actioned')).to_be_visible(); btn(adm,'Refresh').click()
    check('admin: 403, real stats, resolve report, suspend, lift, logs', admin)
    def delete():
        go(a,'/settings'); btn(a,'Delete my account').click(); expect(a).to_have_url(BASE+'/')
    check('delete account', delete)
    br.close()
server.terminate()
check('no uncaught page errors', lambda: (_ for _ in ()).throw(AssertionError(errors[:3])) if errors else None)
print(f'\n{sum(results)}/{len(results)} passed')
raise SystemExit(0 if all(results) else 1)
