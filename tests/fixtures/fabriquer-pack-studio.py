# Transforme pack-editeur.zip en pack STUdio « générique » (comme ceux de STUdio ou Lunii-QT) :
# tous les écrans de type "stage", couverture marquée squareOne, actions sans type.
# Usage : python3 fabriquer-pack-studio.py pack-editeur.zip pack-studio.zip
import json,sys,zipfile
src,out=sys.argv[1],sys.argv[2]
with zipfile.ZipFile(src) as z, zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as o:
    for name in z.namelist():
        data=z.read(name)
        if name=='story.json':
            s=json.loads(data); s['title']='Pack STUdio'
            for st in s['stageNodes']:
                st['squareOne']=st['type']=='cover'; st['type']='stage'; st['position']={'x':0,'y':0}
                if st['squareOne']: st['uuid']='7b8a69e1-a0e6-4fca-8b0f-be0b1e596e6a'
            for a in s['actionNodes']: a.pop('type',None); a['position']={'x':0,'y':0}
            data=json.dumps(s)
        o.writestr(name,data)
