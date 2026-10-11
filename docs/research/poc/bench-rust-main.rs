use serde::Deserialize; use std::io::{BufRead,BufReader}; 
#[derive(Deserialize)] struct U{output_tokens:u64}
#[derive(Deserialize)] struct M{usage:U}
#[derive(Deserialize)] struct R{message:M}
fn main(){ let t=std::time::Instant::now(); let f=BufReader::with_capacity(1<<20,std::fs::File::open("../synth.jsonl").unwrap()); let (mut n,mut tok)=(0,0u64); let mut buf=String::new(); let mut f=f;
 while f.read_line(&mut buf).unwrap()>0 { let r:R=serde_json::from_str(&buf).unwrap(); tok+=r.message.usage.output_tokens; n+=1; buf.clear(); }
 println!("rust typed {} {} {:.1}s",n,tok,t.elapsed().as_secs_f32()); }
