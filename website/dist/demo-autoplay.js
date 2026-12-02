// Autoplay only visible demos. Sound remains an explicit viewer choice.
(() => {
 const videos=[...document.querySelectorAll('.demo-gallery video')];
 const visible=new Set();
 const pausedByUser=new WeakSet();
 const autoPausing=new WeakSet();
 const play=video=>{if(document.hidden||pausedByUser.has(video))return;video.play().catch(()=>{});};
 const pause=video=>{if(video.paused)return;autoPausing.add(video);video.pause();};
 videos.forEach(video=>{
  video.muted=true;video.defaultMuted=true;
  video.addEventListener('pause',()=>{if(autoPausing.has(video)){autoPausing.delete(video);return;}if(!video.ended)pausedByUser.add(video);});
  video.addEventListener('play',()=>{pausedByUser.delete(video);if(!video.muted)videos.forEach(other=>{if(other!==video)other.muted=true;});});
  video.addEventListener('volumechange',()=>{if(!video.muted)videos.forEach(other=>{if(other!==video)other.muted=true;});});
 });
 const observer=new IntersectionObserver(entries=>{entries.forEach(entry=>{if(entry.isIntersecting&&entry.intersectionRatio>=.35){visible.add(entry.target);play(entry.target);}else{visible.delete(entry.target);pause(entry.target);}});},{threshold:[0,.35]});
 videos.forEach(video=>observer.observe(video));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)videos.forEach(pause);else visible.forEach(play);});
})();
