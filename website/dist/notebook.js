// Gentle entry motion; no animation loop, no video autoplay.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
 const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;entry.target.animate([{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],{duration:500,easing:'cubic-bezier(.2,.7,.2,1)'});observer.unobserve(entry.target)}},{threshold:.08});
 document.querySelectorAll('.steps li').forEach(el=>observer.observe(el));
}
