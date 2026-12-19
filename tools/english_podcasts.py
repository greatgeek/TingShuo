"""Compose lesson podcasts using only the existing original en-US recordings."""
from pathlib import Path
import json,subprocess,tempfile
root=Path(__file__).resolve().parents[1]
audio=root/'web/english/audio'
out=audio.parent/'podcasts'
out.mkdir(exist_ok=True)
shows={}
for c in json.loads((root/'backend/internal/english/courses.json').read_text('utf8')):
    id=c['id']
    lines=[f'{id}-s{i}' for i in range(len(c['lines']))]
    study=[k for i,w in enumerate(c['words']) for k in (f'{id}-w{i}',f'{id}-x{i}',lines[w['line']])]
    files=lines+study+lines
    with tempfile.TemporaryDirectory() as td:
        durations=[]
        for i,key in enumerate(files):
            pause=1.2 if len(lines)<=i<len(lines)+len(study) else 0.12
            wav=Path(td)/f'{i}.wav'
            subprocess.run(['ffmpeg','-v','error','-i',audio/(key+'.mp3'),'-af',f'apad=pad_dur={pause}',wav],check=True)
            durations.append(float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',wav])))
        playlist=Path(td)/'files.txt'
        playlist.write_text(''.join(f'file {i}.wav\n' for i in range(len(files))))
        subprocess.run(['ffmpeg','-y','-v','error','-f','concat','-i',playlist,'-b:a','64k',out/(id+'.mp3')],check=True)
        shows[id]={'src':f'/english/podcasts/{id}.mp3','sections':[0,sum(durations[:len(lines)]),sum(durations[:-len(lines)])],
                   'tracks':[dict(key=k,start=round(sum(durations[:i]),3)) for i,k in enumerate(files)]}
        print(id,round(sum(durations)))
(out/'index.json').write_text(json.dumps(shows,indent=2)+'\n')
