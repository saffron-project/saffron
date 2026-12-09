<script lang="ts">import ViewRenderer from './ViewRenderer.svelte';import {onDestroy} from 'svelte';
 import type {ViewNode,ViewAction} from '@saffron/plugin-api';import Icon from './Icon.svelte';
 let {tree,windowId,onAction,values={}}:{tree:ViewNode;windowId:string;onAction:(a:ViewAction)=>void;values?:Record<string,unknown>}=$props();
 let timer:ReturnType<typeof setTimeout>;let inputValue=$state('');let inputId='';let dragTarget:HTMLElement|null=null;
 $effect(()=>{if(tree.type==='input'){if(inputId!==tree.id){inputId=tree.id;inputValue=tree.value;values[tree.id]=tree.value}else if(document.activeElement?.id!==tree.id)inputValue=tree.value}});
 function action(id:string,action:ViewAction['action'],value?:unknown){if(action==='change')values[id]=value;onAction({nodeId:id,action,value,windowId})}
 $effect(()=>{if(['toggle','select','segmented'].includes(tree.type)){const control=tree as {id:string;value:unknown};if(!(control.id in values))values[control.id]=control.value}});
 onDestroy(()=>clearTimeout(timer));
 function input(id:string,value:string){inputValue=value;values[id]=value;clearTimeout(timer);timer=setTimeout(()=>action(id,'change',value),300)}
</script>
{#if tree.type==='stack'||tree.type==='row'}
 <div class:vr-row={tree.type==='row'} class="vr-stack" style:gap={(tree.gap??10)+'px'} style:justify-content={tree.type==='row'?({start:'flex-start',between:'space-between',end:'flex-end'}[tree.justify??'start']):undefined}>{#each tree.children as child,i ((child as any).id??i)}<ViewRenderer tree={child} {windowId} {onAction} {values}/>{/each}</div>
{:else if tree.type==='text'}<span class="tone-{tree.tone??'body'}" class:mono={tree.mono} class:truncate={tree.truncate}>{tree.text}</span>
{:else if tree.type==='empty'}<div class="none">{tree.text}</div>
{:else if tree.type==='icon'}<Icon name={tree.name}/>
{:else if tree.type==='error'}<div class="tone-accent">{tree.text}</div>
{:else if tree.type==='status'}<div class="vr-status vr-row tone-{tree.state==='failed'?'accent':'muted'}"><Icon name={tree.state==='failed'?'x-circle':tree.state==='progress'?'refresh':tree.state==='attention'?'alert-circle':'check'}/><span>{tree.text}</span>{#if tree.trailing}<ViewRenderer tree={tree.trailing} {windowId} {onAction} {values}/>{/if}</div>
{:else if tree.type==='button'}<button class="btn {tree.variant??'neutral'}" class:sm={tree.small} disabled={tree.disabled} onclick={()=>action(tree.id,'click')}>{tree.label}{#if tree.badge}<span>{tree.badge}</span>{/if}{#if tree.trailingIcon}<Icon name={tree.trailingIcon}/>{/if}</button>
{:else if tree.type==='link'}<button class="link" onclick={()=>action(tree.id,'click')}>{tree.label}</button>
{:else if tree.type==='input'}<label class="field">{#if tree.label}<span>{tree.label}</span>{/if}<input class="input" id={tree.id} aria-label={tree.label||tree.placeholder||tree.id} type={tree.secret?'password':'text'} value={inputValue} placeholder={tree.placeholder} oninput={e=>input(tree.id,e.currentTarget.value)} onblur={()=>{clearTimeout(timer);action(tree.id,'change',inputValue)}} onkeydown={e=>{if(e.key==='Enter'){clearTimeout(timer);action(tree.id,'submit',{...values,[tree.id]:inputValue})}}}/></label>
{:else if tree.type==='toggle'}<button class="switch" class:on={tree.value} role="switch" aria-label={tree.id} aria-checked={tree.value} onclick={()=>action(tree.id,'change',!tree.value)}></button>
{:else if tree.type==='select'}<select class="select" aria-label={tree.id} value={tree.value} onchange={e=>action(tree.id,'change',e.currentTarget.value)}>{#each tree.options as o}<option value={o.value}>{o.label}</option>{/each}</select>
{:else if tree.type==='segmented'}<div class="seg">{#each tree.options as o}<button class:on={tree.value===o.value} onclick={()=>action(tree.id,'change',o.value)}>{o.label}</button>{/each}</div>
{:else if tree.type==='card'}
<!-- svelte-ignore a11y_no_noninteractive_tabindex (Only selectable cards have the button role and a tab stop.) -->
<div class="card" class:selected={tree.selected} role={tree.selectable?'button':undefined} tabindex={tree.selectable?0:undefined} onfocusin={()=>{if(tree.selectable)action(tree.id,'select',true)}} onclick={e=>{if(tree.selectable&&!(e.target as HTMLElement).closest('button,input,select'))action(tree.id,'select',true)}} onkeydown={e=>{if(tree.selectable&&e.key==='Enter')action(tree.id,'select',true)}}>{#if tree.menu}<details class="card-menu"><summary>···</summary>{#each tree.menu as m}<button class="btn text sm" onclick={()=>action(tree.id,'menu',m.id)}>{m.label}</button>{/each}</details>{/if}{#each tree.children as child,i ((child as any).id??i)}<ViewRenderer tree={child} {windowId} {onAction} {values}/>{/each}</div>
{:else if tree.type==='list'}<div class="vr-stack">{#each tree.items as item (item.key)}<div role="listitem" draggable={tree.sortable} onpointerdown={e=>dragTarget=e.target as HTMLElement} ondragstart={e=>{if(dragTarget?.closest('button,input,select,textarea,summary,[contenteditable=true]')){e.preventDefault();return}e.dataTransfer?.setData('text/plain',item.key)}} ondragover={e=>e.preventDefault()} ondrop={e=>{e.preventDefault();const source=e.dataTransfer?.getData('text/plain');if(!source||!tree.items.some(item=>item.key===source))return;const keys=tree.items.map(x=>x.key).filter(x=>x!==source);keys.splice(keys.indexOf(item.key),0,source!);action(tree.id||'list','reorder',keys)}}><ViewRenderer tree={item.node} {windowId} {onAction} {values}/></div>{/each}</div>
{:else if tree.type==='section'}<section class="sgroup"><h2>{tree.title}</h2>{#each tree.children as child,i ((child as any).id??i)}<ViewRenderer tree={child} {windowId} {onAction} {values}/>{/each}</section>
{:else if tree.type==='setting'}<div class="srow"><span class="lbl">{tree.label}</span><ViewRenderer tree={tree.control} {windowId} {onAction} {values}/></div>
{/if}
