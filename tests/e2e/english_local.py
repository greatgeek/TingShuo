"""Run against tools/english_preview.py only (disposable local test accounts)."""
from pathlib import Path
import sys
import tempfile
import secrets
import os
from playwright.sync_api import sync_playwright
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'tools'))
import english_preview as dev

URL='http://127.0.0.1:8092'
env=dev.environment()
out=Path(tempfile.gettempdir())/'ts-english-check'
out.mkdir(exist_ok=True)
chrome=os.getenv('CHROME_EXE','G:/TingShuo/agent-browser/browsers/chrome-156.0.8078.47/chrome.exe')


def check(browser,width,height):
    pw=secrets.token_hex(13)
    email='check'+secrets.token_hex(6)+'@example.test'
    dev.account(env,email,pw)
    dev.sql(env,f"""INSERT INTO daily_lesson(id,user_id,lesson_date,status,word_count)
      SELECT gen_random_uuid()::text,id,current_date,'draft',0 FROM "user" WHERE email='{email}'""")
    ctx=browser.new_context(viewport=dict(width=width,height=height),is_mobile=width<500,
                            has_touch=width<500,permissions=['microphone'])
    page=ctx.new_page()
    page.set_default_timeout(6500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('response',lambda r:print('HTTP',r.status,r.url.split('?')[0]) if r.status>=400 and "B61" not in r.url else None)
    def click(a,v=None):
        el=page.locator('[data-en="'+a+'"]'+('' if v is None else '[data-value="'+str(v)+'"]')).first
        el.click()
        page.wait_for_function("!document.body.matches(':has(#en-root button:active)')")
        page.wait_for_timeout(140)
    def shot(name):
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),name
        page.screenshot(path=out/f'{width}-{name}.png',full_page=True)
    try:
        page.goto(URL)
        page.fill('#login-email',email)
        page.fill('#login-pass',pw)
        page.click('#login-btn')
        page.wait_for_selector('#sc-home.on')
        page.click('[data-lang=en]')
        page.wait_for_selector('.en-hero')
        shot('home')
        def get(path):
            return page.evaluate('path=>api(path)',path)
        initial=get('/english')
        assert len(initial['courses'])==3 and initial['state']['items']==[]
        assert get('/me')['target_language']=='en'
        click('open','weak')
        assert 'grab a few' not in page.inner_text('#en-root')
        click('all')
        page.wait_for_function("document.getElementById('en-status').textContent.includes('播放中')")
        click('stop')
        click('step',1)
        click('answer','0:1')
        assert '正确' in page.inner_text('#en-root')
        click('step',2)
        click('loop','weak-s0')
        page.select_option('#en-rate','0.85')
        click('caption',0)
        click('caption',3)
        click('stop')
        click('tag','favorite:weak-s0')
        click('tag','meaning:weak-s0')
        click('tag','speak:weak-s0')
        click('word','weak-w0')
        click('tag','word:weak-w0')
        click('tag','unknown:weak-w0')
        click('tag','missed:weak-w0')
        click('play','weak-x0')
        shot('word')
        click('return')
        click('step',3)
        page.fill('#en-write','wrong')
        click('check')
        assert '对照' in page.inner_text('#en-result')
        page.fill('#en-write',initial['courses'][0]['lines'][0]['text'].lower().strip('?'))
        click('check')
        assert '正确' in page.inner_text('#en-result')
        click('step',4)
        shot('listen')
        if initial['reference']:
            page.locator('#en-root summary').first.click()
            for track in ['B59','B60']:
                click('reference',track)
                assert '播放中' in page.inner_text('#en-status')
                click('stop')
        assert page.evaluate("async()=> (await fetchAuth('/api/v1/english/reference?track=B61')).status")==404
        page.reload()
        page.wait_for_selector('.en-hero')
        assert '拆解发音' in page.inner_text('.en-hero')
        click('open','weak')
        click('step',5)
        # Keep synthetic microphone data local.
        page.route('**/speech/recognize*',lambda route:route.fulfill(json={'text':'Test recording'}))
        click('record')
        page.wait_for_timeout(850)
        click('record')
        page.wait_for_function("document.getElementById('en-transcript').textContent.includes('Test recording')")
        click('replay')
        click('step',6)
        click('partner')
        page.wait_for_selector('#en-record')
        click('step',7)
        click('step',8)
        click('finish')
        page.wait_for_selector('.en-hero')
        click('review')
        for _ in range(4):
            if _==0:
                click('show')
                click('grade','again')
            click('show')
            click('grade','pass')
        data=get('/english')['state']
        assert sum(i['done'] for i in data['items'])==1
        assert sum(i['due'] is not None and i['due']>data['today'] for i in data['items'])==4
        assert len(data['items'])==7 and data['seconds']>0
        click('view','home')
        click('unit','link')
        click('step',8)
        click('finish')
        click('text','plans')
        shot('text')
        click('line',0)
        click('step',8)
        click('finish')
        assert sum(x['done'] for x in get('/english')['state']['items'])==3
        shot('complete')
        page.click('[data-lang=ja]')
        page.wait_for_selector('#sc-home.on')
        assert get('/me')['target_language']=='ja'
        assert sum(x['done'] for x in get('/english')['state']['items'])==3
        assert len(get('/lessons')['lessons'])==1
        for path in ['/notebooks','/favorites/sentences','/reviews/pool','/study/overview','/grammar/lessons','/listening/lessons','/recitation/lessons']:
            get(path)
        assert dev.sql(env,f"""SELECT language||status FROM daily_lesson d JOIN "user" u ON d.user_id=u.id WHERE u.email='{email}'""")=='jadraft'
        assert dev.sql(env,f"""SELECT count(*) FROM study_day d JOIN "user" u ON d.user_id=u.id WHERE u.email='{email}'""")=='0'
        page.click('#home-nb-btn')
        page.wait_for_selector('#sc-notebook.on')
        page.locator('#nb-new-body').get_by_text('取消',exact=True).click()
        page.click('#nav-home')
        page.wait_for_selector('#sc-home.on')
        assert not errors,errors
        print(width,'PASS',len(data['items']),'records, 4 due tomorrow, active seconds',data['seconds'],flush=True)
    except Exception:
        print('JS',errors,'view',page.locator('.screen.on').get_attribute('id',timeout=1500),flush=True)
        page.screenshot(path=out/f'{width}-failed.png')
        raise
    finally:
        ctx.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=chrome,headless=True,args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
        for size in [(1366,850),(390,844)]:
            check(browser,*size)
        browser.close()
