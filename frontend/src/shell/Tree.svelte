<script lang="ts">
 import Tree from './Tree.svelte';import type {TreeNode} from '../bridge';import {state as shellState,mutate,openArticle,report,articleMenu,commitRename} from './index';import Icon from '../ui-kit/Icon.svelte';
 let {nodes,depth=0,parent=''}:{nodes:TreeNode[];depth?:number;parent?:string}=$props();let expanded=$state<Record<string,boolean>>({});
 $effect(()=>{const rename=$shellState.rename;if(rename?.create&&rename.path)for(const node of nodes)if(rename.path===node.path||rename.path.startsWith(node.path+'/'))expanded[node.path]=true});
 function navigate(event:KeyboardEvent){if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;const rows=Array.from((event.currentTarget as HTMLElement).closest('.files')?.querySelectorAll<HTMLButtonElement>('button.row')??[]);const i=rows.indexOf(event.currentTarget as HTMLButtonElement);const next=rows[i+(event.key==='ArrowDown'?1:-1)];if(next){event.preventDefault();event.stopPropagation();next.focus()}}
 function focus(input:HTMLInputElement){input.focus();input.select()}
 function key(event:KeyboardEvent){if(event.key==='Enter'){event.preventDefault();void commitRename((event.currentTarget as HTMLInputElement).value)}else if(event.key==='Escape'){event.stopPropagation();mutate(s=>{s.rename=null})}}
</script>
<ul class="tree">
 {#each nodes as node (node.path)}<li>
 {#if $shellState.rename?.path===node.path&&!$shellState.rename.create}<div class="row" style:padding-left={10+depth*15+'px'}><span class="leaf"></span><input class="input inline-rename" aria-label="新名称" value={$shellState.rename.name} use:focus onkeydown={key} onblur={event=>commitRename(event.currentTarget.value)}/></div>
 {:else}<button class="row" class:sel={$shellState.selected===node.path} style:padding-left={10+depth*15+'px'} onkeydown={navigate} onfocus={()=>mutate(s=>{s.selected=node.path;s.selectionKind=node.kind})} oncontextmenu={e=>articleMenu(e,node.path,node.kind)} onclick={()=>{mutate(s=>{s.selected=node.path;s.selectionKind=node.kind});if(node.kind==='dir')expanded[node.path]=!expanded[node.path];else void openArticle(node.path).catch(report)}}>{#if node.kind==='dir'}<Icon name={expanded[node.path]?'angle-down':'angle-right'}/>{:else}<span class="leaf"></span>{/if}<span class="name">{node.name}</span></button>{/if}
 {#if node.kind==='dir'&&expanded[node.path]}<Tree nodes={node.children||[]} depth={depth+1} parent={node.path}/>{/if}
 </li>{/each}
 {#if $shellState.rename?.create&&$shellState.rename.path===parent}<li class="row" style:padding-left={10+depth*15+'px'}><span class="leaf"></span><input class="input inline-rename" aria-label="文件夹名称" use:focus onkeydown={key} onblur={event=>commitRename(event.currentTarget.value)}/></li>{/if}
</ul>
