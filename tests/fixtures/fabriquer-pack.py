# Fabrique un pack au même format que l'export de l'éditeur
# (couverture, annonce, histoire A, sous-menu B avec histoire C).
# Usage : python3 fabriquer-pack.py sortie.zip VERSION DOSSIER_DES_SONS/
import json,zipfile,sys,uuid
version=int(sys.argv[2]); out=sys.argv[1]; PID="pack-uuid-123"
A=sys.argv[3] if len(sys.argv)>3 else 'sons/'  # dossier des mp3/png de test
def ctrl(w,o,h,p,a): return dict(wheel=w,ok=o,home=h,pause=p,autoplay=a)
stages=[];actions=[]
def st(name,typ,image=None,audio=None,controls=None,**k):
    s=dict(uuid=k.get('uuid',str(uuid.uuid4())),name=name,type=typ,image=image,audio=audio,okTransition=None,homeTransition=k.get('home'),controlSettings=controls); return s
def act(name,typ,opts): a=dict(id=str(uuid.uuid4()),name=name,type=typ,options=[o['uuid'] for o in opts]); return a
tr=lambda a,i=0: dict(actionNode=a['id'],optionIndex=i)
cover=st('Couverture','cover','cover.png','cover.mp3',ctrl(True,True,False,False,False),uuid=PID); stages.append(cover)
# root menu: Story A, Submenu B
oA=st('Histoire A','menu.optionstage','a.png','ta.mp3',ctrl(True,True,True,False,False))
oB=st('Sous-menu B','menu.optionstage','b.png','tb.mp3',ctrl(True,True,True,False,False))
choose=act('Choix','menu.optionsaction',[oA,oB]); actions.append(choose)
q=st('Annonce','menu.questionstage',None,'annonce.mp3',ctrl(False,False,False,False,True)); q['okTransition']=tr(choose)
qa=act('Annonce','menu.questionaction',[q]); actions.append(qa); stages+= [q,oA,oB]
sA=st('Histoire A','story',None,'sa.mp3',ctrl(False,False,True,True,True)); sA['okTransition']=tr(choose,0); sA['homeTransition']=tr(choose,0)
aA=act('Lecture A','story.storyaction',[sA]); actions.append(aA); stages.append(sA); oA['okTransition']=tr(aA)
# submenu B without annonce: Story C
oC=st('Histoire C','menu.optionstage','c.png','tc.mp3',ctrl(True,True,True,False,False),home=tr(choose,1))
chB=act('Choix : B','menu.optionsaction',[oC]); actions.append(chB); stages.append(oC); oB['okTransition']=tr(chB)
sC=st('Histoire C','story',None,'sc.mp3',ctrl(False,False,True,True,True)); sC['okTransition']=tr(chB,0); sC['homeTransition']=tr(chB,0)
aC=act('Lecture C','story.storyaction',[sC]); actions.append(aC); stages.append(sC); oC['okTransition']=tr(aC)
cover['okTransition']=tr(qa)
story=dict(format='v1',title='Pack test',version=version,nightModeAvailable=False,stageNodes=stages,actionNodes=actions)
with zipfile.ZipFile(out,'w') as z:
    z.writestr('story.json',json.dumps(story))
    for f in ['cover.mp3','annonce.mp3','ta.mp3','tb.mp3','tc.mp3','sa.mp3','sc.mp3','cover.png','a.png','b.png','c.png']: z.write(A+f,'assets/'+f)
    z.write(A+'cover.png','thumbnail.png')
