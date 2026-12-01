import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
function load(file){const m={exports:{}};new Function('require','module','exports',ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>{},m,m.exports);return m.exports;}
const g=load('lib/analytics/table-groups.ts');

test('tables menu: each table in its section, for any business',()=>{
 const cases=[['facturas','Facturas'],['compras','Productos comprados'],['empresas','Empresas'],['suministros','Suministros'],
  ['tabla:catalogo_productos','Catálogo de productos'],['tabla:materias_primas','Materias primas'],['plantilla:1','Nóminas','personal'],['plantilla:2','Seguros sociales','personal'],
  ['plantilla:3','Movimientos bancarios','servicios'],['plantilla:4','Recibos de alquiler','alquiler'],['plantilla:5','Recetario','otros'],['plantilla:6','Partes de trabajo','otros']];
 assert.deepEqual(cases.map(([k,l,c])=>g.tableGroup(k,l,c)),['Compras','Compras','Compras','Suministros y local','Compras','Compras','Personal','Personal','Banco','Suministros y local','Producción','Otras']);
});
