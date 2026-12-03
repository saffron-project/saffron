import {it,expect,vi} from 'vitest';
import {cleanName,saveImages} from './main.js';
import type {PluginContext} from '@saffron/plugin-api';
it('cleans file names and uses final asset references with encoded segments',async()=>{const writeAsset=vi.fn(async()=> 'assets/pic (2)#.png');const ctx={workspace:{writeAsset}} as unknown as PluginContext;expect(cleanName(' a b?.png. ')).toBe('a-b-.png');expect(await saveImages(ctx,[{name:'a.png',data:new Uint8Array([1])}],{path:'notes/a.md',title:'a'})).toBe('![](<assets/pic%20(2)%23.png>)');expect(writeAsset.mock.calls[0][0]).toBe('notes/a.md');});
