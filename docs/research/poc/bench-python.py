import json,time,resource
t=time.time(); n=tok=0
with open('synth.jsonl','rb') as f:
    for l in f:
        o=json.loads(l); n+=1; tok+=o['message']['usage']['output_tokens']
print('python',n,tok,round(time.time()-t,1),'s rssMB',resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024)
