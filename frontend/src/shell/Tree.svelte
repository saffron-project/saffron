<script lang="ts">
 import Tree from './Tree.svelte';import type {TreeNode} from '../bridge';import {state as shellState,mutate,openArticle,report,articleMenu,commitRename} from './index';import Icon from '../ui-kit/Icon.svelte';
 let {nodes,depth=0,parent=''}:{nodes:TreeNode[];depth?:number;parent?:string}=$props();let expanded=$state<Record<string,boolean>>({});
 $effect(()=>{const rename=$shellState.rename;if(rename?.create&&rename.path)for(const node of nodes)if(rename.path===node.path||rename.path.startsWith(node.path+'/'))expanded[node.path]=true});
 function navigate(event:KeyboardEvent){if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;const rows=Array.from((event.currentTarget as HTMLElement).closest('.files')?.querySelectorAll<HTMLButtonElement>('button.row')??[]);const i=rows.indexOf(event.currentTarget as HTMLButtonElement);const next=rows[i+(event.key==='ArrowDown'?1:-1)];if(next){event.preventDefault();event.stopPropagation();next.focus()}}
 function focus(input:HTMLInputElement){input.focus();input.select()}
 function key(event:KeyboardEvent){if(event.key==='Enter'){event.preventDefault();void commitRename((event.currentTarget as HTMLInputElement).value)}else if(event.key==='Escape'){event.stopPropagation();mutate(s=>{s.rename=null})}}

 function trackSelection(tree: HTMLUListElement) {
   if (depth !== 0) return;
   const highlight = tree.querySelector<HTMLLIElement>(':scope > .tree-selection');
   if (!highlight) return;

   let movement: Animation | undefined;
   let movementBottom: number | undefined;
   let targetTop: number | undefined;
   let keyboard = false;
   const reduced = matchMedia('(prefers-reduced-motion: reduce)');
   const listeners = new AbortController();
   const input = { capture: true, signal: listeners.signal };
   window.addEventListener('pointerdown', () => {
     keyboard = false;
   }, input);
   window.addEventListener('keydown', () => {
     keyboard = true;
   }, input);
   reduced.addEventListener('change', () => {
     if (reduced.matches && movementBottom !== undefined) movement?.cancel();
   }, { signal: listeners.signal });

   const update = () => {
     const selected = tree.querySelector('.row.sel');
     if (!selected || !tree.clientHeight) {
       movement?.cancel();
       highlight.hidden = true;
       return;
     }

     const row = selected.getBoundingClientRect();
     const origin = tree.getBoundingClientRect().top - tree.scrollTop;
     const top = row.top - origin;
     const transform = (y: number, width = 1, height = row.height) =>
       `translateY(${y}px) scale(${width}, ${height / row.height})`;
     const target = transform(top);
     // A running transform can keep the scroll area tall after a folder closes.
     const contentBottom = (tree.lastElementChild?.getBoundingClientRect().bottom ?? row.bottom) - origin;
     if (movementBottom !== undefined && movementBottom > contentBottom + 1) {
       movement?.cancel();
       movementBottom = undefined;
     }
     const current = highlight.hidden ? null : highlight.getBoundingClientRect();
     highlight.hidden = false;
     if (targetTop === top) return;
     targetTop = top;
     highlight.style.transform = target;
     movement?.cancel();
     movementBottom = undefined;
     if (!current || !highlight.animate) return;
     if (matchMedia(reduced.media).matches) {
       movement = highlight.animate([{ opacity: 0.55 }, { opacity: 1 }], 150);
       return;
     }

     const currentBottom = current.bottom - origin;
     if (currentBottom > contentBottom + 1) return;
     movementBottom = Math.max(currentBottom, row.bottom - origin);
     const from = current.top - origin;
     const distance = top - from;
     const stretch = Math.min(Math.abs(distance) * 0.3, row.height * 0.65);
     const middle = from + distance * 0.55 - (distance < 0 ? stretch : 0);
     movement = highlight.animate([
       { transform: transform(from, current.width / highlight.offsetWidth, current.height) },
       { transform: transform(middle, 0.85, row.height + stretch), offset: 0.55 },
       { transform: target },
     ], { duration: keyboard ? 210 : 280, easing: 'ease-in-out' });
   };

   const changes = new MutationObserver(update);
   changes.observe(tree, {
     attributes: true,
     attributeFilter: ['class'],
     childList: true,
     subtree: true,
   });
   const size = new ResizeObserver(update);
   size.observe(tree);
   update();
   return {
     destroy() {
       listeners.abort();
       movement?.cancel();
       changes.disconnect();
       size.disconnect();
     },
   };
 }
</script>
<ul class="tree" class:tree-root={depth === 0} use:trackSelection>
 {#if depth === 0}<li class="tree-selection" aria-hidden="true" hidden></li>{/if}
 {#each nodes as node (node.path)}<li>
 {#if $shellState.rename?.path===node.path&&!$shellState.rename.create}<div class="row" style:padding-left={10+depth*15+'px'}><span class="leaf"></span><input class="input inline-rename" aria-label="新名称" value={$shellState.rename.name} use:focus onkeydown={key} onblur={event=>commitRename(event.currentTarget.value)}/></div>
 {:else}<button class="row" class:sel={$shellState.selected===node.path} style:padding-left={10+depth*15+'px'} onkeydown={navigate} onfocus={()=>mutate(s=>{s.selected=node.path;s.selectionKind=node.kind})} oncontextmenu={e=>articleMenu(e,node.path,node.kind)} onclick={()=>{mutate(s=>{s.selected=node.path;s.selectionKind=node.kind});if(node.kind==='dir')expanded[node.path]=!expanded[node.path];else void openArticle(node.path).catch(report)}}>{#if node.kind==='dir'}<Icon name={expanded[node.path]?'angle-down':'angle-right'}/>{:else}<span class="leaf"></span>{/if}<span class="name">{node.name}</span></button>{/if}
 {#if node.kind==='dir'&&expanded[node.path]}<Tree nodes={node.children||[]} depth={depth+1} parent={node.path}/>{/if}
 </li>{/each}
 {#if $shellState.rename?.create&&$shellState.rename.path===parent}<li class="row" style:padding-left={10+depth*15+'px'}><span class="leaf"></span><input class="input inline-rename" aria-label="文件夹名称" use:focus onkeydown={key} onblur={event=>commitRename(event.currentTarget.value)}/></li>{/if}
</ul>
