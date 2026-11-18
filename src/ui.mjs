import blessed from 'blessed';
import path from 'node:path';
import {safeText} from './context.mjs';
import {audioDoctor} from './audio.mjs';

const HELP=`ECHO — partenaire de travail et d'apprentissage

ÉCRIRE
Entrez votre texte dans le cadre du bas. Entrée ajoute une ligne.
Ctrl-S envoie le message. Ctrl-E ouvre votre éditeur externe ($EDITOR).
Tab change de panneau. Page précédente/suivante fait défiler la conversation.

NAVIGUER
F2 : conversations et import depuis Codex
F3 : mémoire personnelle / projet et propositions à valider
F4 : identité, profil, pédagogie, modèle, voix et préférences
F5 : projets et fiches de contexte
F10 : cette aide
Ctrl-C : quitter proprement

PARLER
F6 : démarrer / terminer un message vocal (120 secondes maximum).
Le texte reconnu est placé dans la zone de saisie : Ctrl-S pour l'envoyer.
F7 : lire la dernière réponse avec Glød.
F8 : commencer / terminer un appel. Le silence termine chaque prise.
F9 : arrêter la voix, le micro et la réponse en cours.
Le micro reste fermé pendant la lecture. Un casque est conseillé.
Les appels sont des tours de parole : pas d'interruption vocale automatique.

COMMANDES
/new                         nouvelle conversation dans le même projet
/project /chemin             changer de projet
/resume                      historique Echo et import Codex
/search texte                rechercher dans les messages enregistrés
/remember fait               mémoriser pour ce projet
/personal fait               mémoriser une préférence personnelle
/memory                      consulter / corriger / oublier les souvenirs
/cards                       gérer les fiches de référence
/attach /chemin/fichier       ajouter un fichier texte à une fiche (16 Ko max.)
/identity                    construire votre assistant
/summary                     voir ou corriger le résumé de la conversation
/rename titre                renommer la conversation
/export /chemin/fichier.md    exporter sans écraser un fichier existant
/voice                       activer / couper la lecture automatique
/call                        démarrer / terminer un appel
/doctor                      vérifier les outils locaux (aucun appel facturé)
/help                        cette aide
/quit                        quitter

Les souvenirs approuvés et le profil sont réinjectés entre conversations.
Les propositions ne sont utilisées qu'après validation. Une fiche sans
mots-clés s'active toujours ; sinon, ses mots-clés sont séparés par des virgules.
Les données sont locales ; les requêtes Codex et ElevenLabs sont distantes.`;

export function createUI({engine,store,audio,demo=false,onClose}){
  const keys=['C-c','C-s','f2','f3','f4','f5','f6','f7','f8','f9','f10','tab','S-tab','pageup','pagedown'];
  const screen=blessed.screen({smartCSR:true,fullUnicode:true,dockBorders:true,title:'Echo',ignoreLocked:keys});
  const palette={bg:'#101815',fg:'#dfe9df',border:'#42564a',accent:'#b9d99c',muted:'#99ac9f'};
  const base={parent:screen,border:'line',style:{fg:palette.fg,bg:palette.bg,border:{fg:palette.border}},padding:{left:1,right:1}};
  const header=blessed.box({parent:screen,top:0,height:3,left:0,right:0,tags:false,style:{fg:palette.accent,bg:'#1b2a21'},padding:{left:2}});
  const sidebar=blessed.list({...base,top:3,left:0,width:29,bottom:9,label:' CONVERSATIONS ',keys:true,mouse:true,scrollable:true,style:{...base.style,selected:{fg:'#101815',bg:palette.accent},item:{fg:palette.muted}}});
  const chat=blessed.box({...base,top:3,left:29,right:0,bottom:9,label:' ÉCHANGE ',keys:true,mouse:true,scrollable:true,alwaysScroll:true,scrollbar:{ch:'│',style:{fg:palette.accent}}});
  const statusbar=blessed.box({parent:screen,bottom:8,height:1,left:1,right:1,style:{fg:palette.accent,bg:palette.bg}});
  const input=blessed.textarea({...base,bottom:2,height:6,left:0,right:0,label:' MESSAGE · Ctrl-S envoyer · Entrée nouvelle ligne ',inputOnFocus:true,keys:true,mouse:true});
  const footer=blessed.box({parent:screen,bottom:0,height:2,left:1,right:0,style:{fg:palette.muted,bg:palette.bg},content:'F2 Historique  F3 Mémoire  F4 Echo  F5 Projet  F6 Micro  F7 Écouter  F8 Appel\nF9 Stop  F10 Aide  Tab Navigation  Ctrl-C Quitter'});
  let messages=[],streaming='',sessions=[],notice='Prêt. Écrivez une idée ou appuyez sur F6 pour parler.',modal=null,recording=false,transcribing=false,call=false,closed=false,playing=false,contextCount=0;
  let renderTimer,recordLimit,submitting=false,audioEpoch=0,opening=false;
  function status(text){notice=safeText(text);draw();}
  function draw(){if(closed)return;const narrow=screen.width<90;sidebar.hidden=narrow;chat.left=narrow?0:29;header.setContent(`echo  /  ${demo?'DÉMONSTRATION':'PARTENAIRE DE TRAVAIL'}\n${safeText(path.basename(engine.cwd)||engine.cwd)}  ·  ${call?'APPEL':recording?'MICRO OUVERT':playing?'GLØD':'ÉCRIT'}  ·  ${store.get('model')||'modèle Codex par défaut'}  ·  ${contextCount} souvenirs en contexte`);statusbar.setContent(notice);screen.render();}
  function renderChat(follow=true){
    let text=messages.map(m=>`${m.role==='user'?'VOUS':'ECHO'}${m.status&&m.status!=='completed'?' · '+m.status:''}\n${safeText(m.text)}`).join('\n\n────────────────────────────────────────\n\n');
    if(streaming)text+=(text?'\n\n────────────────────────────────────────\n\n':'')+'ECHO · réflexion\n'+safeText(streaming);
    chat.setContent(text||`E C H O\n\nUn espace pour travailler et comprendre.\n\nJe peux vous aider à explorer un projet, clarifier une idée et apprendre.\n\nF4 : définissez mon identité, votre profil et ma façon de vous expliquer les choses.\nF3 : construisez notre mémoire commune.\nF5 : choisissez votre projet et ses fiches de référence.\n\nÉcrivez ci-dessous. La voix reste disponible à tout moment.`);
    if(follow)chat.setScrollPerc(100);draw();
  }
  function refresh(){sessions=store.sessions();sidebar.setItems(sessions.map(s=>safeText(s.title)));const i=sessions.findIndex(s=>s.id===engine.session?.id);if(i>=0)sidebar.select(i);draw();}
  function focusInput(){if(!closed&&!modal){input.focus();if(!input._reading)input.readInput();draw();}}
  function endInput(){if(input._reading)input._done?.('stop');}
  function blocked(){if(engine.busy||recording||transcribing||submitting||call||opening){status('Terminez ou interrompez le tour en cours avec F9.');return true;}return false;}
  function fail(error){status(error.statusCode?`ElevenLabs : erreur ${error.statusCode}. Vérifiez les droits et crédits du compte.`:error.message||String(error));}
  async function action(fn){try{await fn()}catch(e){fail(e)}}
  function choose(title,rows){
    if(modal)return Promise.resolve(null);endInput();
    return new Promise(resolve=>{
      const box=blessed.list({...base,top:'center',left:'center',width:'85%',height:'75%',label:' '+title+' · Entrée choisir · Échap fermer ',keys:true,mouse:true,scrollable:true,style:{...base.style,selected:{fg:'#101815',bg:palette.accent}},items:rows.map(r=>safeText(r.label))});modal=box;
      const finish=value=>{box.destroy();modal=null;setImmediate(focusInput);resolve(value)};
      box.on('select',(_,index)=>finish(rows[index]?.value));box.key('escape',()=>finish(null));box.focus();screen.render();
    });
  }
  function edit(title,value='',{multiline=true}={}){
    if(modal)return Promise.resolve(null);endInput();
    return new Promise(resolve=>{
      const box=blessed.textarea({...base,top:'center',left:'center',width:'88%',height:multiline?'75%':7,label:' '+title+' · Ctrl-S enregistrer · Échap annuler ',keys:true,mouse:true,inputOnFocus:true,value});modal=box;
      let done=false;const finish=v=>{if(done)return;done=true;box._done?.('stop');box.destroy();modal=null;setImmediate(focusInput);resolve(v)};
      box.key('C-s',()=>finish(box.getValue()));box.key('escape',()=>finish(null));box.focus();box.readInput();screen.render();
    });
  }
  async function showText(title,text){await choose(title,[...safeText(text).split('\n').map(line=>({label:line||' ',value:null}))]);}
  async function selectSession(id){if(blocked())return;audio.stopPlayback();playing=false;status('Chargement de la conversation…');const result=await engine.select(id);messages=result.messages;streaming='';renderChat();refresh();status(result.warning||'Conversation reprise avec son contexte.');}
  async function history(){if(blocked())return;const rows=[{label:'＋ Nouvelle conversation',value:'new'},{label:'↗ Importer une conversation Codex',value:'codex'},...store.sessions().map(s=>({label:`${s.title}  ·  ${path.basename(s.cwd)}`,value:s.id}))];const id=await choose('Historique',rows);if(id==='new'){engine.newConversation();messages=[];renderChat();refresh()}else if(id==='codex')await importCodex();else if(id)await selectSession(id);}
  async function importCodex(){let cursor;do{status('Recherche des conversations Codex…');const page=await engine.codex.list(cursor);const rows=page.data.map(s=>({label:`${s.name||s.preview?.slice(0,80)||s.id} · ${s.cwd||''}`,value:s}));if(page.nextCursor)rows.push({label:'→ Page suivante',value:'next'});const selected=await choose('Importer depuis Codex',rows);if(selected==='next'){cursor=page.nextCursor;continue}if(selected){status('Import de l’historique…');const result=await engine.importThread(selected);messages=result.messages;renderChat();refresh();status(result.warning||'Conversation Codex importée.')}break;}while(cursor);}
  async function memories(){
    if(blocked())return;
    const active=store.memories(engine.cwd),pending=store.memories(engine.cwd,{pending:true});
    const selected=await choose('Mémoire',[
      {label:'＋ Ajouter un souvenir personnel',value:{add:'personal'}},{label:'＋ Ajouter un souvenir de projet',value:{add:'project'}},
      ...pending.map(m=>({label:`? À VALIDER · ${m.text}`,value:m})),...active.map(m=>({label:`${m.scope==='personal'?'PERSONNEL':'PROJET'} · ${m.text}`,value:m}))]);
    if(!selected)return;
    if(selected.add){const text=await edit('Nouveau souvenir');if(text?.trim()){store.addMemory(text,{scope:selected.add,cwd:engine.cwd,source:'Ajout manuel'});status('Souvenir enregistré.')}return;}
    const op=await choose('Souvenir',[
      {label:selected.text,value:'view'},...(selected.state==='pending'?[{label:'✓ Approuver ce souvenir',value:'approve'}]:[]),
      {label:'Modifier le texte',value:'edit'},{label:'Voir la source',value:'source'},{label:'Supprimer / rejeter',value:'delete'}]);
    if(op==='approve'){store.approve(selected.id);status('Souvenir approuvé ; il sera disponible dès le prochain échange.');}
    if(op==='delete'){store.forget(selected.id);status('Souvenir supprimé de la mémoire active. Les messages historiques restent conservés.');}
    if(op==='edit'){const text=await edit('Modifier le souvenir',selected.text);if(text!==null){store.editMemory(selected.id,text);status('Souvenir modifié.')}}
    if(op==='source'){const source=store.db.prepare('SELECT * FROM messages WHERE id=?').get(selected.source);await showText('Source du souvenir',source?source.text:selected.source||'Source inconnue.');}
    if(op==='view')await showText('Souvenir',selected.text);
  }
  async function settings(){
    if(blocked())return;
    const selected=await choose('Construire Echo',[
      {label:'Identité · caractère et manière de travailler',value:'identity'},
      {label:'Votre profil · contexte, préférences et objectifs',value:'profile'},
      {label:'Pédagogie · comment Echo vous aide à apprendre',value:'teaching'},
      {label:'Modèle Codex · choisir parmi les modèles disponibles',value:'model'},
      {label:`Voix · identifiant (${store.get('voiceId')})`,value:'voiceId'},
      {label:`Lecture automatique · ${store.get('autoVoice')==='true'?'activée':'désactivée'}`,value:'autoVoice'},
      {label:`Propositions de souvenirs · ${store.get('memorySuggestions')==='true'?'activées':'désactivées'}`,value:'memorySuggestions'},
      {label:'Diagnostic local',value:'doctor'}]);
    if(!selected)return;
    if(selected==='doctor')return doctor();
    if(['autoVoice','memorySuggestions'].includes(selected)){store.set(selected,store.get(selected)==='true'?'false':'true');status('Préférence enregistrée.');draw();return;}
    if(selected==='model'){
      status('Chargement des modèles…');const page=await engine.codex.models();const model=await choose('Modèle',[{label:'Configuration Codex par défaut',value:''},...page.data.map(m=>({label:m.displayName||m.model,value:m.model}))]);
      if(model!==null){store.set('model',model);status('Modèle enregistré.');}return;
    }
    const text=await edit({identity:'Identité d’Echo',profile:'Votre profil de travail',teaching:'Approche pédagogique',voiceId:'Identifiant de la voix'}[selected],store.get(selected),{multiline:selected!=='voiceId'});
    if(text!==null){if(!text.trim()||text.length>12000)throw Error('Valeur requise, 12000 caractères maximum.');store.set(selected,text.trim());status('Configuration enregistrée et appliquée au prochain échange.');}
  }
  async function cards(){
    const selected=await choose('Fiches de contexte',[{label:'＋ Créer une fiche pour ce projet',value:'new'},...store.cards(engine.cwd).map(c=>({label:`${c.enabled?'●':'○'} ${c.title} · ${c.keywords||'toujours active'}`,value:c.id}))]);
    if(!selected)return;
    const card=selected==='new'?{title:'',keywords:'',text:'',cwd:engine.cwd}:store.card(selected);
    if(selected!=='new'){
      const op=await choose(card.title,[{label:'Lire / modifier la fiche',value:'edit'},{label:card.enabled?'Désactiver':'Activer',value:'toggle'},{label:'Supprimer',value:'delete'}]);
      if(op==='toggle'){store.saveCard({...card,enabled:!card.enabled});return status('Fiche mise à jour.');}if(op==='delete'){store.deleteCard(card.id);return status('Fiche supprimée.');}if(op!=='edit')return;
    }
    const title=await edit('Titre de la fiche',card.title,{multiline:false});if(title===null)return;
    const keywords=await edit('Mots-clés séparés par des virgules · vide = toujours active',card.keywords,{multiline:false});if(keywords===null)return;
    const text=await edit('Contenu de référence',card.text);if(text===null)return;
    store.saveCard({...card,title:title.trim(),keywords:keywords.trim(),text});status('Fiche enregistrée.');
  }
  async function projects(){
    if(blocked())return;
    const projects=[...new Set([engine.cwd,...store.sessions().map(s=>s.cwd)])];
    const op=await choose('Projets et contexte',[{label:'＋ Ouvrir un dossier de projet',value:'open'},{label:'Fiches de référence du projet actuel',value:'cards'},{label:'Résumé de la conversation actuelle',value:'summary'},...projects.map(cwd=>({label:cwd,value:{cwd}}))]);
    if(op==='cards')return cards();if(op==='summary')return summary();
    const cwd=op==='open'?await edit('Dossier de projet',engine.cwd,{multiline:false}):op?.cwd;
    if(cwd){await engine.project(cwd.trim());messages=[];renderChat();refresh();status('Projet sélectionné. Nouvelle conversation prête.');}
  }
  async function summary(){if(!engine.session)throw Error('Commencez une conversation pour créer son résumé.');const value=await edit('Résumé de travail',store.getSession(engine.session.id).summary);if(value!==null){store.summary(engine.session.id,value.slice(0,2000));engine.session=store.getSession(engine.session.id);status('Résumé enregistré.');}}
  async function doctor(){const d=audioDoctor();await showText('Diagnostic',`Codex : ${engine.codex.command||'codex'} (connexion au premier échange)\nMicro : ${d.micro?'ffmpeg disponible':'ffmpeg absent'}\nLecture : ${d.player?'ffplay disponible':'ffplay absent'}\nElevenLabs : ${d.key?'clé chargée':'clé absente'}\nVoix : ${process.env.ELEVENLABS_VOICE_ID||store.get('voiceId')}\nBase locale : ${store.directory}\nProjet : ${engine.cwd}\n\nCe diagnostic ne capture pas le micro et ne consomme aucun crédit.`);}
  async function send(text,oral=false){
    if(engine.busy||submitting||transcribing||recording)return status('Un tour est déjà en cours.');
    if(!text.trim())return;
    if(text.trim().startsWith('/')){await command(text.trim());return;}
    submitting=true;audio.stopPlayback();messages.push({role:'user',text});streaming='';input.clearValue();renderChat();status('Echo réfléchit…');
    try{
      const result=await engine.send(text,{oral,onSession:refresh,onDelta:value=>{streaming=value.split('<echo_state>')[0];clearTimeout(renderTimer);renderTimer=setTimeout(()=>renderChat(),35);}});
      if(closed)return;
      clearTimeout(renderTimer);streaming='';messages=store.getMessages(engine.session.id);contextCount=engine.lastContext?.memories.length||0;refresh();renderChat();
      const proposals=store.memories(engine.cwd,{pending:true}).length;status(result.status==='completed'?`À vous.${proposals?' '+proposals+' souvenir(s) à valider avec F3.':''}`:'Réponse interrompue.');
      if(result.status==='completed'&&(call||store.get('autoVoice')==='true')){
        if(demo)status('Démo : aucune requête audio envoyée.');else{playing=true;status('Glød vous répond…');await audio.speak(result.text);playing=false;}
      }
    }catch(e){call=false;playing=false;clearTimeout(renderTimer);streaming='';if(engine.session)messages=store.getMessages(engine.session.id);renderChat();fail(e);}finally{submitting=false;focusInput();}
    if(call)await startMicro();
  }
  async function startMicro(){
    if(demo)return status('Démo : micro et services distants désactivés.');
    if(modal||engine.busy||submitting||transcribing||recording||opening)return;
    if(input.getValue().trim())throw Error('Envoyez ou effacez le brouillon avant d’ouvrir le micro.');
    const epoch=audioEpoch;opening=true;status('Ouverture du micro…');
    try{await audio.startRecording({onSilence:call?()=>action(finishMicro):undefined,onFailure:e=>{recording=false;call=false;clearTimeout(recordLimit);audio.cancelRecording().catch(()=>{});fail(e)}});}finally{opening=false;}
    if(epoch!==audioEpoch||closed){await audio.cancelRecording();return;}
    recording=true;recordLimit=setTimeout(()=>action(finishMicro),119000);status(call?'APPEL · je vous écoute ; une pause termine votre tour.':'MICRO OUVERT · F6 termine et transcrit ; F9 annule.');
  }
  async function finishMicro(){
    if(!recording||transcribing)return;const epoch=audioEpoch;recording=false;clearTimeout(recordLimit);transcribing=true;status('Transcription du message vocal…');
    try{const text=await audio.finishRecording();transcribing=false;if(epoch!==audioEpoch||closed)return;if(call)await send(text,true);else{input.setValue(text);status('Transcription prête. Modifiez-la puis Ctrl-S pour envoyer.');focusInput();}}catch(e){call=false;if(epoch===audioEpoch&&!closed)fail(e)}finally{transcribing=false;draw();}
  }
  async function toggleMicro(){if(recording)return finishMicro();if(engine.busy||submitting||transcribing)return status('Echo est occupé ; F9 pour interrompre.');return startMicro();}
  async function toggleCall(){if(call){audioEpoch++;call=false;clearTimeout(recordLimit);await audio.cancelRecording();recording=false;audio.stopPlayback();playing=false;status('Appel terminé.');return;}if(blocked())return;if(input.getValue().trim())throw Error('Envoyez ou effacez le brouillon avant l’appel.');call=true;try{await startMicro()}catch(e){call=false;throw e}}
  async function stop(){audioEpoch++;call=false;clearTimeout(recordLimit);await audio.cancelRecording();recording=false;audio.stopPlayback();playing=false;await engine.interrupt();status('Arrêt demandé.');}
  async function command(line){const i=line.indexOf(' ');const cmd=i<0?line:line.slice(0,i),arg=i<0?'':line.slice(i+1).trim();input.clearValue();
    if(cmd==='/quit')return close();if(cmd==='/help')return showText('Aide',HELP);if(cmd==='/doctor')return doctor();
    if(blocked())return;
    switch(cmd){
      case '/new':engine.newConversation();messages=[];renderChat();refresh();break;
      case '/project':await engine.project(arg);messages=[];renderChat();refresh();break;
      case '/resume':await history();break;
      case '/rename':if(!engine.session||!arg)throw Error('Sélectionnez une conversation et indiquez un titre.');store.rename(engine.session.id,arg.slice(0,120));engine.session=store.getSession(engine.session.id);refresh();status('Conversation renommée.');break;
      case '/export':if(!arg)throw Error('Indiquez le chemin du fichier à créer.');status('Export enregistré : '+await engine.exportConversation(arg));break;
      case '/memory':await memories();break;
      case '/identity':await settings();break;
      case '/cards':await cards();break;
      case '/summary':await summary();break;
      case '/remember':case '/personal':store.addMemory(arg,{scope:cmd==='/personal'?'personal':'project',cwd:engine.cwd,source:engine.session?.id||'Ajout manuel'});status('Souvenir enregistré.');break;
      case '/rename':if(!engine.session||!arg)throw Error('Sélectionnez une conversation et indiquez un titre.');store.rename(engine.session.id,arg);engine.session=store.getSession(engine.session.id);refresh();break;
      case '/export':if(!arg)throw Error('Indiquez le chemin du fichier Markdown à créer.');status('Export : '+await engine.exportConversation(arg));break;
      case '/attach':await engine.attach(arg);status('Fichier ajouté aux fiches du projet (F5).');break;
      case '/search':{const results=store.search(arg);const hit=await choose('Résultats de recherche',results.map(m=>({label:`${m.title} · ${m.text.replace(/\n/g,' ').slice(0,110)}`,value:m})));if(hit){await selectSession(hit.session_id);const needle=safeText(hit.text).slice(0,70);const lines=chat.getContent().split('\n');chat.scrollTo(Math.max(0,lines.findIndex(l=>l.includes(needle))));draw();}break;}
      case '/voice':store.set('autoVoice',store.get('autoVoice')==='true'?'false':'true');status('Lecture automatique '+(store.get('autoVoice')==='true'?'activée.':'désactivée.'));break;
      case '/call':await toggleCall();break;
      default:status('Commande inconnue. F10 pour l’aide.');
    }
  }
  async function close(){if(closed)return;closed=true;audioEpoch++;engine.cancelled=true;clearTimeout(renderTimer);clearTimeout(recordLimit);engine.codex.close();await audio.close();await engine.idle;screen.destroy();await onClose?.();}
  sidebar.on('select',(_,index)=>{if(sessions[index])action(()=>selectSession(sessions[index].id))});
  screen.key('C-s',()=>{if(!modal&&!call)action(()=>send(input.getValue()))});
  screen.key('C-c',()=>action(close));
  const bind=(key,fn)=>screen.key(key,()=>{if(!modal)action(fn)});
  bind('f2',history);bind('f3',memories);bind('f4',settings);bind('f5',projects);bind('f6',toggleMicro);
  bind('f7',async()=>{if(recording||transcribing||engine.busy||submitting||playing||call)return status('Echo est occupé.');const last=[...messages].reverse().find(m=>m.role==='assistant');if(last){if(demo)return status('Démo : lecture audio désactivée.');playing=true;try{await audio.speak(last.text)}finally{playing=false;draw()}}});
  bind('f8',toggleCall);bind('f9',stop);bind('f10',()=>showText('Aide',HELP));
  bind('pageup',()=>{chat.scroll(-Math.max(1,Number(chat.height)-3));draw()});bind('pagedown',()=>{chat.scroll(Math.max(1,Number(chat.height)-3));draw()});
  screen.key(['tab','S-tab'],()=>{if(modal)return;if(screen.focused===input){endInput();(sidebar.hidden?chat:sidebar).focus();}else if(screen.focused===sidebar)chat.focus();else focusInput();draw()});
  engine.codex.on?.('activity',status);engine.codex.on?.('fault',e=>{if(!closed)fail(e)});
  screen.on('resize',draw);screen.on('destroy',()=>{closed=true});refresh();renderChat();focusInput();
  return {screen,close,status,load:async id=>selectSession(id)};
}
