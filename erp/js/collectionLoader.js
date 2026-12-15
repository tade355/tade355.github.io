// One bounded, prioritized queue shared by startup, navigation and refreshes.
// A collection commits only after every server page succeeds.
export function createCollectionLoader({load,commit,concurrency=4}) {
 const jobs=new Map(),queue=[];let active=0,sequence=0;
 function pump(){
  queue.sort((a,b)=>a.priority-b.priority||a.sequence-b.sequence);
  while(active<concurrency&&queue.length){
   const job=queue.shift();job.started=true;active++;
   const finish=(data,error)=>{
    try{commit(job.key,data,error);}catch(e){error=e;}
    jobs.delete(job.key);active--;setTimeout(pump,0);
    if(error)job.reject(error);else job.resolve(data);
   };
   Promise.resolve().then(()=>load(job.key)).then(data=>finish(data,null),error=>finish(null,error));
  }
 }
 return {
  request(key,priority=0){
   const previous=jobs.get(key);
   if(previous){previous.priority=Math.min(previous.priority,priority);return previous.promise;}
   let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});
   const job={key,priority,promise,resolve,reject,sequence:sequence++,started:false};jobs.set(key,job);queue.push(job);pump();return promise;
  },
  has:key=>jobs.has(key),
  get pending(){return jobs.size;},
  // Jobs somebody is waiting on (priority below the background level).
  foreground(background=5){let n=0;for(const job of jobs.values())if(job.priority<background)n++;return n;},
 };
}
