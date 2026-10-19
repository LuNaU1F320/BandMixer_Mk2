(() => {
  const track = {id:'preview-song',title:'잠시 멈춰도 다시 이어지는 아주 긴 곡 제목 — iOS 화면 확인',stems:['vocals.flac','drums.flac','bass.flac','other.flac'],duration:245,fourthLabel:'other',settings:{gains:[1,.8,.7,.65],muted:[false,false,false,false],speed:1,looping:false}};
  const view = {tracks:[track,{...structuredClone(track),id:'preview-second',title:'짧은 테스트 곡'}],selectedId:track.id,coverPath:null,masterVolume:.8,job:{active:false,stage:'',detail:''},root:''};
  const selectedTrack = () => view.tracks.find(item => item.id===view.selectedId);
  const state = {ready:true,playing:false,position:32,duration:245,speed:1,looping:false};
  let range = null;
  const emit = () => window.onPlaybackStateChange?.({...state});
  const library = () => {window.onLibraryViewUpdate?.(structuredClone(view));emit();};
  window.AndroidBridge = {
    getLibraryView:()=>JSON.stringify(view), selectTrack:id=>{view.selectedId=id;library();},
    play:()=>{state.playing=true;emit();},pause:()=>{state.playing=false;emit();},
    seek:value=>{state.position=Math.max(0,Math.min(state.duration,value));emit();},
    setSettings:(id,json)=>{selectedTrack().settings=JSON.parse(json);Object.assign(state,{speed:selectedTrack().settings.speed,looping:selectedTrack().settings.looping});emit();},
    setMasterVolume:value=>{view.masterVolume=value;},previewStemGain:()=>{},
    setLoopRange:(id,a,b,enabled)=>{range=enabled?{a,b}:null;},
    renameTrack:(id,title)=>{selectedTrack().title=title;library();},updateFourthLabel:(id,label)=>{selectedTrack().fourthLabel=label;library();},
    pickAndSeparateAudio:()=>{},startYoutubeSeparation:()=>{},cancelSeparation:()=>{},deleteTrack:()=>{},convertTrackToFlac:()=>{}
  };
  window.previewTask = stage => {
    view.job = {active:!!stage && stage!=='error',stage,detail:stage==='error'?'음원을 처리하지 못했습니다. 다시 시도해 주세요.':'SCNet 44100Hz rr2 internal',progress:0.4};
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
