import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitWithin} from '../app/image-reduce';

test('fitWithin mantém a proporção, limita o lado maior e nunca amplia',()=>{
 assert.deepEqual(fitWithin(4000,3000,2400),{w:2400,h:1800});
 assert.deepEqual(fitWithin(3000,4000,2400),{w:1800,h:2400});
 assert.deepEqual(fitWithin(800,600,2400),{w:800,h:600});
 assert.deepEqual(fitWithin(2400,2400,2400),{w:2400,h:2400});
});
