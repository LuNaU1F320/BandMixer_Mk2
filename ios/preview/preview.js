(() => {
  const frame=document.querySelector('iframe'), wrap=document.querySelector('.frame-wrap');
  const device=document.getElementById('device');
  let dimensions=device.value.split(',').map(Number), proposed=true;
  function fit(){const available=document.querySelector('.stage').clientWidth-40;const scale=Math.min(1,available/dimensions[0]);frame.style.width=dimensions[0]+'px';frame.style.height=dimensions[1]+'px';frame.style.transform=`scale(${scale})`;wrap.style.width=dimensions[0]*scale+'px';wrap.style.height=dimensions[1]*scale+'px';document.getElementById('size').textContent=`${dimensions[0]} × ${dimensions[1]}`;}
  function scenario(){frame.contentWindow.previewScenario?.({rename:document.getElementById('rename').checked,loop:document.getElementById('loop').checked});}
  async function load(){let html=await(await fetch('../../android/app/src/main/assets/web/index.html', {cache:'no-store'})).text();const base=new URL('../../android/app/src/main/assets/web/',location.href).href;const mock=new URL('mock.js?v=17',location.href).href;const presentation=new URL('../Resources/Presentation.js',location.href).href;const css=new URL('../Resources/Layout.css?v=17',location.href).href;html=html.replace('app.css', 'app.css?v=17').replace('app.js', 'app.js?v=17');html=html.replace('<head>',`<head><base href="${base}"><script src="${mock}"></script>`);if(proposed)html=html.replace('</head>',`<link rel="stylesheet" href="${css}"><script defer src="${presentation}"></script></head>`);frame.srcdoc=html;fit();}
  function taskScenario(){frame.contentWindow.previewTask?.(document.getElementById('task').value);}
  frame.addEventListener('load',()=>{scenario();taskScenario();});
  document.getElementById('task').addEventListener('change',taskScenario);
  device.addEventListener('change',()=>{dimensions=device.value.split(',').map(Number);fit();});
  document.getElementById('rotate').addEventListener('click',()=>{dimensions.reverse();fit();});
  for(const id of ['before','after'])document.getElementById(id).addEventListener('click',()=>{proposed=id==='after';document.getElementById('before').setAttribute('aria-pressed',String(!proposed));document.getElementById('after').setAttribute('aria-pressed',String(proposed));load();});
  document.getElementById('rename').addEventListener('change',scenario);document.getElementById('loop').addEventListener('change',scenario);
  window.addEventListener('resize',fit);load();
})();
