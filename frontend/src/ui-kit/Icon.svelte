<script lang="ts">
 import {icons} from './icons';let {name,pluginId}:{name:string;pluginId?:string}=$props();let key=$derived(name.replace('reicon:',''));let custom=$derived(!!pluginId&&!name.startsWith('reicon:')&&!icons[name]);let raw=$derived(icons[key]||icons['puzzle']);let inner=$derived(/stroke=/.test(raw)?raw.replace(/stroke-width="[\d.]+"/g,'stroke-width="2"'):raw.replace(/<path /g,'<path stroke="currentColor" stroke-width="0.5" stroke-linejoin="round" '));
</script>
<span class="ico">{#if custom}<img src={'/plugins/'+pluginId+'/'+name} alt="" aria-hidden="true"/>{:else}<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">{@html inner}</svg>{/if}</span>
