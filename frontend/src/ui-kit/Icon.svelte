<script lang="ts">
 import {icons} from './icons';let {name}:{name:string}=$props();let raw=$derived(icons[name.replace('reicon:','')]||icons['puzzle']);let inner=$derived(/stroke=/.test(raw)?raw.replace(/stroke-width="[\d.]+"/g,'stroke-width="2"'):raw.replace(/<path /g,'<path stroke="currentColor" stroke-width="0.5" stroke-linejoin="round" '));
</script>
<span class="ico"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true">{@html inner}</svg></span>
