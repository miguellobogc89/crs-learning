import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
function load(file,deps={}){const m={exports:{}};new Function('require','module','exports',ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>{if(n in deps)return deps[n];throw Error(n);},m,m.exports);return m.exports;}
const q=load('lib/analytics/table-query.ts');
const v=load('lib/analytics/table-view.ts',{'./table-query':q});
const o=load('lib/analytics/tables-overview.ts');
const cols=[{key:'fecha',label:'Fecha',kind:'date'},{key:'receptor',label:'Receptor',filter:true},{key:'total',label:'Total',kind:'money'},{key:'doc',label:'Doc',kind:'document'}];

test('saved view: validated against the current columns; unknown or invalid parts forgotten',()=>{
 assert.deepEqual(v.normalizeView(null,cols),v.DEFAULT_VIEW);
 assert.deepEqual(v.normalizeView({hidden:['doc','borrada','doc'],groupBy:'receptor',sort:{key:'total',dir:'desc'},pageSize:50},cols),
  {hidden:['doc'],groupBy:'receptor',sort:{key:'total',dir:'desc'},pageSize:50,widths:{},shown:[]});
 assert.equal(v.normalizeView({groupBy:'total'},cols).groupBy,null,'amounts are not grouped by');
 assert.equal(v.normalizeView({groupBy:'doc'},cols).groupBy,null);
 assert.equal(v.normalizeView({pageSize:7},cols).pageSize,25);
 assert.equal(v.normalizeView({sort:{key:'total',dir:'up'}},cols).sort,null);
 assert.deepEqual(v.normalizeView({hidden:cols.map(c=>c.key)},cols).hidden,[],'never every column hidden');
 // When saving, only the shape is checked.
 assert.deepEqual(v.normalizeView({hidden:['x',3],groupBy:'y',extra:1}),{hidden:['x'],groupBy:'y',sort:null,pageSize:25,widths:{},shown:[]});
})

test('saved view: column widths kept per column, within limits, only for existing columns',()=>{
 assert.deepEqual(v.normalizeView({widths:{fecha:150.6,total:5,receptor:5000,borrada:200,doc:'ancho'}},cols).widths,{fecha:151,total:v.MIN_WIDTH,receptor:v.MAX_WIDTH});
 assert.deepEqual(v.normalizeView({widths:[1,2]},cols).widths,{});
 assert.equal(v.columnWidth(cols[0],{fecha:222}),222,'the dragged width wins');
 assert.equal(v.columnWidth({key:'p',label:'P',width:300}),300,'then the column own width');
 assert.equal(v.columnWidth(cols[2]),130,'then one by kind');
});

test('grouping: rows of each value in their order, totals per group, biggest first, empty last',()=>{
 const rows=[{receptor:'Ana',total:10},{receptor:null,total:5},{receptor:'Luis',total:1},{receptor:'Ana',total:2.5},{receptor:'Luis',total:null},{receptor:'Bea',total:3}];
 const g=v.groupRows(rows,cols,'receptor');
 assert.deepEqual(g.map(x=>[x.label,x.rows.length,x.totals.total]),[['Ana',2,12.5],['Luis',2,1],['Bea',1,3],['(vacío)',1,5]]);
 assert.deepEqual(g[0].rows.map(r=>r.total),[10,2.5],'keeps the incoming (sorted) order');
});

test('tables overview: what needs a look, each linking where it is solved',()=>{
 const doc=(estado)=>({importId:'i',importFileId:'f'+Math.random(),archivo:'a.pdf',partes:1,estado,registros:0,error:null});
 const groups=[
  {familia:'laboral',tipo:'nomina',subtipo:null,label:'Nómina',plantilla:null,documentos:[doc('pendiente'),doc('pendiente')]},
  {familia:'x',tipo:'y',subtipo:null,label:'Ignorados',plantilla:null,documentos:[doc('ignorado')]},
  {familia:'f',tipo:'recibo',subtipo:'alquiler',label:'Recibo',plantilla:{id:'T1',nombre:'Alquileres'},documentos:[doc('error'),doc('pendiente'),doc('procesado')]}];
 const invoices={key:'facturas',label:'Facturas',description:'',columns:[],rows:[{emisor:'A',receptor:'B',total:1},{emisor:null,receptor:'B',total:null},{emisor:'A',receptor:'B',total:2}]};
 const items=o.tablesReview({invoices,duplicatedLines:2,groups});
 assert.deepEqual(items.map(i=>i.key),['sin_tabla:laboral|nomina|','error:T1','nuevos:T1','sin_empresa','sin_total','lineas_dobles']);
 assert.equal(items[0].href,'/analytics?view=tablas&sintabla=laboral%7Cnomina%7C');
 assert.equal(items[1].href,'/analytics?view=tablas&table=plantilla%3AT1');
 assert.equal(items[0].title,'Nómina: 2 documentos sin tabla');
 assert.deepEqual(o.tablesReview({invoices:{...invoices,rows:[]},duplicatedLines:0,groups:[]}),[]);
 assert.deepEqual(o.tableCards([invoices,{...invoices,key:'tabla:catalogo'},{...invoices,key:'plantilla:X'}]).map(c=>[c.key,c.rows,c.origin]),[['facturas',3,'base'],['tabla:catalogo',3,'asistente'],['plantilla:X',3,'documentos']]);
});

test('tables overview: columns to complete become review items that open the table filtered on the empty ones',()=>{
 const o=load('lib/analytics/tables-overview.ts');
 const eq={key:'tabla:equivalencias',label:'Equivalencias',description:'',columns:[{key:'ingrediente',label:'Ingrediente'},{key:'producto',label:'Producto',link:'tabla:catalogo',completar:true}],
  rows:[{ingrediente:'Leche',producto:'LECHE P6'},{ingrediente:'Nata',producto:null},{ingrediente:'Sal',producto:null}]};
 const items=o.tablesReview({invoices:{rows:[]},duplicatedLines:0,groups:[],tables:[eq]});
 assert.deepEqual(items.map(i=>[i.title,i.href,i.action]),[['Equivalencias: 2 filas por completar','/analytics?view=tablas&table=tabla%3Aequivalencias&pendiente=producto','Completar']]);
});

test('a group row reads like one summarised row: shared values, added amounts, price ranges, «distintos»',()=>{
 const cols=[{key:'producto',label:'Producto'},{key:'materia',label:'Materia prima'},{key:'proveedor',label:'Proveedor'},{key:'factura',label:'Factura'},
  {key:'cantidad',label:'Cantidad',kind:'number'},{key:'precio',label:'Precio unitario',kind:'money'},{key:'importe',label:'Importe',kind:'money'},{key:'nota',label:'Nota'}];
 const rows=[{producto:'SOLAN DE CABRAS 50CL',materia:'Agua',proveedor:'Makro',factura:'A1',cantidad:24,precio:0.3,importe:7.2,nota:null},
  {producto:'SOLAN DE CABRAS 50CL',materia:'Agua',proveedor:'Makro',factura:'A2',cantidad:12,precio:0.32,importe:3.84,nota:null}];
 const [g]=v.groupRows(rows,cols,'producto');
 assert.deepEqual(g.cells,{materia:{type:'same',value:'Agua'},proveedor:{type:'same',value:'Makro'},factura:{type:'mixed',count:2},
  cantidad:{type:'sum',value:36},precio:{type:'range',min:0.3,max:0.32},importe:{type:'sum',value:11.04},nota:{type:'empty'}});
 assert.deepEqual(v.groupCell([{p:1},{p:1}],{key:'p',label:'Precio',kind:'money'}),{type:'same',value:1},'same price: shown once');
});

test('columns hidden by default: out of sight until shown, and the person can still hide or show any column',()=>{
 const c2=[{key:'a',label:'A'},{key:'b',label:'B',defaultHidden:true}];
 const v0=v.normalizeView(null,c2);
 assert.deepEqual(c2.map(c=>v.isHidden(c,v0)),[false,true]);
 const v1={...v0,...v.toggleColumn(v0,c2,'b')};
 assert.deepEqual(c2.map(c=>v.isHidden(c,v1)),[false,false]);assert.deepEqual(v1.shown,['b']);
 const v2={...v1,...v.toggleColumn(v1,c2,'b')};
 assert.equal(v.isHidden(c2[1],v2),true);
 assert.deepEqual(v.toggleColumn(v0,c2,'a'),{hidden:[],shown:[]},'never every column hidden');
 assert.deepEqual(v.normalizeView({hidden:['a']},c2).shown,['a','b'],'a saved view hiding everything shows all');
});
