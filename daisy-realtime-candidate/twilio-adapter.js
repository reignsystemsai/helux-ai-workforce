'use strict';

const {createSession}=require('./realtime');
const {createGoodbyePlayback}=require('../goodbye-playback');

function bridgeAuthorizedTwilio({
  socket,streamSid,answeredAt,section,brief,greetingAudio,goodbyeAudio,fixedAudio,key,model,voice,
  sendApproved,save,reportError,hangup,
}){
  if(!streamSid||!Number.isFinite(answeredAt)||!greetingAudio||!goodbyeAudio)throw Error('Authorized stream and prepared audio required');
  let openingTimer, ended=false, heardOpening=false, ready=false, ending=false;
  const send=message=>{if(!ended&&socket.readyState===1)socket.send(JSON.stringify({...message,streamSid}));};
  const media=payload=>send({event:'media',media:{payload}});
  const mark=name=>send({event:'mark',mark:{name}});
  const playback=createGoodbyePlayback({sendMark:mark,onPlayed:()=>{void hangup();}});
  const openingMark='daisy-realtime-opening';
  const session=createSession({
    key,model,voice,section,brief,save,
    sendApproved,
    ready(){
      ready=true;
      if(heardOpening)session.openingPlayed();
    },
    error:reportError,
    media:send,
    playFixed(name,line){
      const clip=fixedAudio?.[name];
      if(!clip){reportError(Error('Prepared fixed clip missing: '+name));return;}
      media(clip);
      queueMicrotask(()=>save?.({daisy:line}));
    },
    finishAfterPlayback(){
      if(ended||ending)return;
      ending=true;
      playback.begin(1);
      media(goodbyeAudio);
      playback.audio();
      playback.complete('completed');
    },
  });
  openingTimer=setTimeout(()=>{
    if(ended)return;
    media(greetingAudio);
    mark(openingMark);
  },Math.max(0,1500-(Date.now()-answeredAt)));
  return {
    receive(packet){
      if(ended||packet.streamSid!==streamSid)return;
      if(packet.event==='media'&&ready&&!ending)session.append(packet.media.payload);
      if(packet.event==='mark'){
        if(packet.mark.name===openingMark&&!heardOpening){
          heardOpening=true;
          if(ready)session.openingPlayed();
        }
        playback.acknowledge(packet.mark.name);
      }
    },
    close(){
      if(ended)return;
      ended=true;
      clearTimeout(openingTimer);
      playback.invalidate();
      session.close();
    },
  };
}
module.exports={bridgeAuthorizedTwilio};
