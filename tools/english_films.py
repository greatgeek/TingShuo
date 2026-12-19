"""Build the local sample film pack from original voice tracks and canvas art."""
from pathlib import Path
import json, os, base64, subprocess, tempfile
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
web=root/'web'
out=web/'english'/'films'
out.mkdir(exist_ok=True)
def run(*args):
    subprocess.run(['ffmpeg','-loglevel','error','-y',*args],check=True)
def duration(p):
    return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',p]))
def build(browser,tmp):
    page=browser.new_page()
    page.set_content('<canvas width="640" height="360"></canvas>')
    page.add_script_tag(path=str(web/'js/en-art.js'))
    catalog=[]
    for c in json.loads((root/'backend/internal/english/courses.json').read_text('utf8')):
        key=c['id']
        wav=tmp/'audio.wav'
        tracks=[]
        for i in range(len(c['lines'])):
            p=tmp/f'{i}.wav'
            run('-i',web/'english/audio'/f'{key}-s{i}.mp3','-ar','24000','-ac','1',p)
            tracks.append(p)
        listing=tmp/'files.txt'
        listing.write_text(''.join(f"file {p.name}\n" for p in tracks))
        run('-f','concat','-safe','0','-i',listing,wav)
        edges=[0]
        for p in tracks:
            edges.append(round(edges[-1]+duration(p),3))
        catalog.append(dict(course=key,src=f'/english/films/{key}.mp4',edges=edges,art=key))
        with subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','image2pipe','-framerate','15','-i','-','-i',wav,'-c:v','libx264','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',out/f'{key}.mp4'],stdin=subprocess.PIPE) as encoder:
            for frame in range(int(edges[-1]*15)+1):
                t=frame/15
                line=sum(x<=t for x in edges[1:])
                data=page.evaluate("""([k,t,i])=>{const c=document.querySelector('canvas');drawScene(c,k,t,i%2,0);return c.toDataURL().split(',')[1]}""",[key,t,line])
                encoder.stdin.write(base64.b64decode(data))
            encoder.stdin.close()
            if encoder.wait():raise RuntimeError('render failed')
        print(key,edges[-1],duration(out/f'{key}.mp4'),flush=True)
    (out/'index.json').write_text(json.dumps(catalog,indent=2)+'\n')
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
        br=pw.chromium.launch(headless=True,executable_path=os.getenv('CHROME_EXE','G:/TingShuo/agent-browser/browsers/chrome-156.0.8078.47/chrome.exe'))
        build(br,Path(tmp))
        br.close()
