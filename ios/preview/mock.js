(() => {
  const track = {id:'preview-song',title:'잠시 멈춰도 다시 이어지는 아주 긴 곡 제목 — iOS 화면 확인',stems:['vocals.flac','drums.flac','bass.flac','other.flac'],duration:245,fourthLabel:'other',settings:{gains:[1,.8,.7,.65],muted:[false,false,false,false],speed:1,looping:false}};
  const view = {tracks:[track,{...structuredClone(track),id:'preview-second',title:'짧은 테스트 곡'}],selectedId:track.id,coverPath:null,masterVolume:.8,job:{active:false,stage:'',detail:''},root:''};
  const selectedTrack = () => view.tracks.find(item => item.id===view.selectedId);
  const state = {ready:true,playing:false,position:32,duration:245,speed:1,looping:false};
  let range = null;
  const emit = () => window.onPlaybackStateChange?.({...state});
  const library = () => {window.onLibraryViewUpdate?.(structuredClone(view));emit();};
  let queue = {items:[],paused:false,canAdd:true}, queueTicks = 0;
  const publishQueue = () => { view.job.queue=structuredClone(queue); window.onJobProgress?.(structuredClone(view.job)); };
  function nextQueued(){
    if(queue.paused || queue.items.some(item=>item.state==='running'))return;
    const next=queue.items.find(item=>item.state==='waiting');
    if(next){next.state='running';queueTicks=0;view.job={active:true,stage:'downloading',detail:'',progress:0};}
    publishQueue();
  }
  function addQueued(text){
    if(!queue.items.some(item=>item.state==='waiting'||item.state==='running'))queue={items:[],paused:false,canAdd:true};
    text.split(/\r?\n/).map(url=>url.trim()).filter(Boolean).forEach((url,index)=>queue.items.push({id:crypto.randomUUID(),url,title:`테스트 대기 곡 ${queue.items.length+1}`,state:'waiting',detail:''}));
    nextQueued();publishQueue();
  }
  function cancelQueued(){
    queue.paused=true;
    const current=queue.items.find(item=>item.state==='running');if(current){current.state='cancelled';current.detail='작업을 중단했습니다.';}
    view.job={active:false,stage:'cancelled',detail:'대기열을 중단했습니다.'};publishQueue();
  }
  setInterval(()=>{
    const current=queue.items.find(item=>item.state==='running');if(!current||queue.paused)return;
    queueTicks++;
    view.job.stage=queueTicks<5?'downloading':queueTicks<14?'inferencing':'writing';view.job.progress=queueTicks/18;
    if(queueTicks>=18){current.state='complete';view.job={active:false,stage:'complete',detail:''};nextQueued();}
    publishQueue();
  },500);
  window.AndroidBridge = {
    supportsYoutubeQueue:true, keepsLibraryOpenOnSelection:true, getLibraryView:()=>JSON.stringify(view), selectTrack:id=>{view.selectedId=id;library();},
    play:()=>{state.playing=true;emit();},pause:()=>{state.playing=false;emit();},
    seek:value=>{state.position=Math.max(0,Math.min(state.duration,value));emit();},
    setSettings:(id,json)=>{selectedTrack().settings=JSON.parse(json);Object.assign(state,{speed:selectedTrack().settings.speed,looping:selectedTrack().settings.looping});emit();},
    setMasterVolume:value=>{view.masterVolume=value;},previewStemGain:()=>{},
    setLoopRange:(id,a,b,enabled)=>{range=enabled?{a,b}:null;},
    renameTrack:(id,title)=>{selectedTrack().title=title;library();},updateFourthLabel:(id,label)=>{selectedTrack().fourthLabel=label;library();},
    pickAndSeparateAudio:()=>{},startYoutubeSeparation:addQueued,cancelSeparation:cancelQueued,removeQueuedYouTube:id=>{queue.items=queue.items.filter(item=>item.id!==id||item.state==='running');publishQueue();},retryQueuedYouTube:id=>{const item=queue.items.find(item=>item.id===id&&['failed','cancelled'].includes(item.state));if(!item)return;item.state='waiting';item.detail='';queue.paused=false;nextQueued();publishQueue();},resumeYouTubeQueue:()=>{queue.paused=false;nextQueued();},deleteTrack:()=>{},convertTrackToFlac:()=>{}
  };
  window.previewTask = stage => {
    if(stage==='queue'){queue={items:[],paused:false,canAdd:true};addQueued('https://youtu.be/jNQXAC9IVRw\nhttps://youtu.be/aqz-KE-bpKQ\nhttps://youtu.be/9bZkp7q19f0');return;}
    if(stage==='queue-error'){
      queue={paused:true,canAdd:true,items:[{id:'retry-demo',url:'https://youtu.be/jNQXAC9IVRw',title:'중단된 곡 — 아주 긴 제목이 있어도 버튼과 오류 안내가 잘리지 않는지 확인',state:'cancelled',detail:'백그라운드 작업이 중단됐습니다. 다시 시도해 주세요. · '+ '이전 버전의 긴 진단 내용 '.repeat(40)}]};
      view.job={active:false,stage:'cancelled',detail:queue.items[0].detail};publishQueue();return;
    }
    queue={items:[],paused:false,canAdd:true};
    view.job = {active:!!stage && !['error','complete'].includes(stage),stage,detail:stage==='error'?'음원을 처리하지 못했습니다. 다시 시도해 주세요.':'SCNet 44100Hz rr2 internal',progress:0.4};
    window.onJobProgress?.(view.job);
  };
  window.previewScenario = ({rename,loop}) => {
    document.getElementById('rename-box').hidden=!rename;
    document.getElementById('rename-input').value=selectedTrack().title;
    if(loop){state.position=30;emit();document.getElementById('ab-set-a').click();state.position=75;emit();document.getElementById('ab-set-b').click();}
    else document.getElementById('ab-clear').click();
  };
  document.addEventListener('DOMContentLoaded',()=>{library();setInterval(()=>{if(state.playing){state.position+=.1*state.speed;if(range&&state.position>=range.b)state.position=range.a;if(state.position>=state.duration){state.position=state.looping?0:state.duration;if(!state.looping)state.playing=false;}}emit();},100);});
})();
