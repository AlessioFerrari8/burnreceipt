import json, random, sys
random.seed(1)
target = 1<<30; n=0; i=0
words = "the quick brown fox jumps over lazy dog refactor function test build error stack trace".split()
with open('synth.jsonl','w') as f:
    while n < target:
        r = random.random()
        size = 400 if r<0.5 else (3000 if r<0.9 else random.choice([30000,200000]))
        text = ' '.join(random.choice(words) for _ in range(size//6))
        rec = {"type":"assistant" if i%2 else "user","timestamp":f"2026-03-{1+i%28:02d}T10:{i%60:02d}:00.000Z","sessionId":"abc","message":{"role":"assistant","model":"claude-x","content":[{"type":"text","text":text}],"usage":{"input_tokens":random.randint(1,5000),"output_tokens":random.randint(1,2000)}}}
        s = json.dumps(rec)+"\n"; f.write(s); n+=len(s); i+=1
print(i,'lines',n/1e6,'MB')
