import { createReadStream } from 'node:fs'; import readline from 'node:readline';
const mode = process.argv[2]; const t=performance.now(); let n=0, tok=0, bytes=0;
if (mode==='readline'){ const rl=readline.createInterface({input:createReadStream('synth.jsonl'),crlfDelay:Infinity});
 for await (const l of rl){ const o=JSON.parse(l); n++; tok+=o.message.usage.output_tokens; } }
else { // manual chunk split on \n, bytes; decode per line
 const NL=10; let carry=null;
 for await (const chunk of createReadStream('synth.jsonl',{highWaterMark:1<<20})){
   let buf = carry? Buffer.concat([carry,chunk]):chunk; let s=0, i;
   while((i=buf.indexOf(NL,s))!==-1){ const o=JSON.parse(buf.toString('utf8',s,i)); n++; tok+=o.message.usage.output_tokens; s=i+1; }
   carry = s<buf.length? Buffer.from(buf.subarray(s)):null; } }
console.log(mode,{n,tok,sec:((performance.now()-t)/1000).toFixed(1),rssMB:Math.round(process.memoryUsage().rss/1048576)});
