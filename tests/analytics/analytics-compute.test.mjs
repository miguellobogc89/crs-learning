import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
function load(file,deps={}){const m={exports:{}};new Function('require','module','exports',ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>{if(n in deps)return deps[n];throw Error(n);},m,m.exports);return m.exports;}
const pa=load('lib/purchases/analytics.ts',{'@/lib/assistant/data/query':load('lib/assistant/data/query.ts'),'./rules':load('lib/purchases/rules.ts')});
const sup=load('lib/analytics/supplies.ts');
const a=load('lib/analytics/compute.ts',{'./supplies':sup,'@/lib/knowledge/intake/writer/duplicates':load('lib/knowledge/intake/writer/duplicates.ts'),'@/lib/purchases/analytics':pa,'@/lib/purchases/catalog':load('lib/purchases/catalog.ts',{'./analytics':pa})});

// Synthetic workspace (no customer data).
const row=(id,values)=>({id,values});
const data={
 companies:[row('c1',{legal_name:'Lácteos Norte SL',tax_identifier:'B00000000'}),row('c2',{legal_name:'Eléctrica Sur SA',tax_identifier:'A00000000'}),row('own',{legal_name:'Mi Negocio'})],
 invoices:[
  row('i1',{invoice_number:'F1',issue_date:'2026-01-10',total_amount:'121.00',net_amount:'100.00',tax_amount:'21.00',expense_category:'compras'}),
  row('i2',{invoice_number:'F2',issue_date:'2026-01-20',total_amount:'60.50',expense_category:'suministros',period_end:'2026-01-15'}),
  row('i3',{invoice_number:'F3',issue_date:'2026-03-05',net_amount:'50.00',expense_category:'compras'}),
  row('i4',{invoice_number:'R1',issue_date:'2026-03-06',total_amount:'-10.00',expense_category:'rectificativas'}),
  row('i5',{invoice_number:'X',total_amount:'99.00'}),
  row('i6',{invoice_number:'V1',issue_date:'2026-03-07',total_amount:'500.00',direction:'emitida'}),
  row('i7',{invoice_number:'F7',issue_date:'2026-03-08',total_amount:'5.00'}),
 ],
 lines:[
  row('l1',{description:'Leche entera',quantity:'12',line_total:'10.00',line_total_with_tax:'11.00'}),
  row('l2',{description:'LECHE  ENTERA',quantity:'6',line_total:'5.00',source_ticket_date:'2026-03-01'}),
  row('l3',{description:'Término de energía',line_total:'40.00'}),
  row('l4',{description:'Nata',line_total:'3.00',source_ticket_date:'2025-01-01'}),
 ],
 supplies:[row('s1',{supply_type:'electricidad',supply_point_id:'ES0000',tariff:'2.0TD'})],
 consumption:[row('e1',{period:'P1',energy_kwh:'100'}),row('e2',{period:'P2',energy_kwh:'50'}),row('e3',{period:'Total',energy_kwh:'160'})],
 telecom:[],
 relations:{invoice_issuer:[['c1','i1'],['c2','i2'],['c1','i3']],invoice_customer:[['own','i1']],invoice_lines:[['i1','l1'],['i3','l2'],['i2','l3'],['i1','l4']],
  invoice_supply_point:[['s1','i2']],invoice_energy_consumption:[['i2','e1'],['i2','e2'],['i2','e3']],supply_point_holder:[['own','s1']]},
};

test('spend per month and category: continuous months, total (or net) amounts, received invoices only',()=>{
 const d=a.computeDashboard(data);
 assert.deepEqual(d.months,['2026-01','2026-02','2026-03'],'empty months between are kept so the axis is honest');
 assert.equal(d.spend[0].values.compras,121);assert.equal(d.spend[0].values.suministros,60.5);
 assert.equal(d.spend[1].total,0);
 assert.equal(d.spend[2].values.compras,50,'net amount when there is no total');
 assert.equal(d.spend[2].values.rectificativas,-10);
 assert.equal(d.spend[2].values.otros,5,'no category → Otros');
 assert.deepEqual(d.categories,['suministros','compras','rectificativas','otros'],'fixed order, only categories with data');
 assert.equal(d.kpis.totalSpend,226.5,'the issued invoice (a sale) is not spend');
 assert.equal(d.kpis.invoices,5);assert.equal(d.kpis.suppliers,2);
 assert.equal(d.kpis.lastMonth,'2026-03');assert.equal(d.kpis.lastMonthSpend,45);assert.equal(d.kpis.previousMonthSpend,0);
 assert.deepEqual(d.excluded,{withoutDate:1,withoutAmount:0,withoutCategory:2});
});

test('monthsBack keeps only the most recent months',()=>{
 const d=a.computeDashboard(data,2);
 assert.deepEqual(d.months,['2026-02','2026-03']);assert.equal(d.kpis.totalSpend,45);
});

test('top suppliers and products: products merge by name, use the ticket date, skip supply concepts and out-of-range lines',()=>{
 const d=a.computeDashboard(data);
 assert.deepEqual(d.topSuppliers[0],{name:'Lácteos Norte SL',spend:171,invoices:2});
 assert.ok(d.topSuppliers.some(s=>s.name==='Sin emisor identificado'));
 assert.equal(d.topProducts.length,1);
 assert.deepEqual(d.topProducts[0],{name:'Leche entera',quantity:18,spend:16,lines:2},'with-tax amount preferred');
});

test('electricity: a printed total wins over its periods, by the month the period ends',()=>{
 assert.deepEqual(a.computeDashboard(data).electricity,[{month:'2026-01',kwh:160}]);
 const noTotal={...data,consumption:data.consumption.slice(0,2)};
 assert.deepEqual(a.computeDashboard(noTotal).electricity,[{month:'2026-01',kwh:150}]);
});

test('useful tables: readable columns, joined names, no relation tables, document links and editable cells',()=>{
 assert.deepEqual([...a.TABLE_KEYS],['facturas','compras','empresas','suministros','ventas'],'consumos (monthly totals) is not listed');
 const docs={...data,documents:{i1:{fileId:'FILE-1',fileName:'f1.pdf'}}};
 const f=a.buildTable(docs,'facturas');
 assert.equal(f.rows[0].numero,'F7','newest first');
 const f1=f.rows.find(r=>r.numero==='F1');
 assert.equal(f1.emisor,'Lácteos Norte SL');assert.equal(f1.receptor,'Mi Negocio');assert.equal(f1.categoria,'Compras');assert.equal(f1.tipo,'Gasto');
 assert.equal(f1.documento,'FILE-1');assert.equal(f1._id,'i1');assert.equal(f1._type,'invoice');
 assert.equal(f.rows.find(r=>r.numero==='V1').tipo,'Ingreso');
 assert.equal(f.columns.find(c=>c.key==='tipo').edit.field,'direction');
 const alias={...docs,companies:docs.companies.map(c=>c.values.legal_name==='Lácteos Norte SL'?{...c,values:{...c.values,trade_name:'Lácteos'}}:c)};
 assert.equal(a.buildTable(alias,'facturas').rows.find(r=>r.numero==='F1').emisor,'Lácteos','the alias is the name shown');
 assert.equal(a.buildTable(alias,'empresas').rows.find(r=>r.alias==='Lácteos').empresa,'Lácteos Norte SL','Empresas keeps the legal name');
 const v=a.buildTable(docs,'ventas');
 assert.deepEqual(v.rows.map(r=>r.numero),['V1'],'Ventas: only the invoices the business issued');
 assert.deepEqual(v.columns.map(c=>c.label),['Nº factura','Fecha emisión','Cliente','Base imponible','IVA (€)','Total','Documento']);
 const screen=a.buildTable(docs,'compras',{screen:true}), full=a.buildTable(docs,'compras');
 assert.ok(screen.columns.every(c=>!c.defaultHidden)&&screen.columns.length<full.columns.length,'on screen only the business columns');
 assert.ok(!screen.columns.some(c=>c.key==='materia_prima'));
 assert.equal(full.columns.find(c=>c.key==='envases').edit.field,'quantity','Envases can be corrected');
 const c=a.buildTable(docs,'compras');
 assert.ok(!c.rows.some(r=>r.producto==='Término de energía'));
 assert.equal(c.rows.find(r=>r.producto==='LECHE  ENTERA').fecha,'2026-03-01');assert.equal(c.rows.find(r=>r.producto==='Leche entera').documento,'FILE-1');
 const e=a.buildTable(data,'empresas');
 assert.deepEqual(e.rows.map(r=>[r.empresa,r.facturas,r.gasto]),[['Lácteos Norte SL',2,171],['Eléctrica Sur SA',1,60.5],['Mi Negocio',1,0]]);
 assert.equal(a.buildTable(data,'proveedores').key,'empresas','old links keep working');
 assert.equal(e.columns.find(c=>c.key==='empresa').edit.field,'legal_name');
 const s=a.buildTable(data,'suministros');
 assert.deepEqual(s.rows.map(r=>[r._id,r.tipo,r.proveedor,r.contrato,r.consumo,r.total,r.origen]),[['i2','Luz','Eléctrica Sur','ES0000',160,60.5,'Factura']],'one row per bill, with its kWh');
 assert.equal(a.buildTable(data,'otra').key,'facturas');
});

test('income: invoices issued by «Mi empresa» (or marked emitida) are income, not spend; a mark wins',()=>{
 const own={...data,companies:data.companies.map(c=>c.id==='c1'?{...c,values:{...c.values,is_own_company:true}}:c)};
 const d=a.computeDashboard(own);
 assert.equal(d.kpis.totalSpend,55.5,'F1 and F3 (issued by my company) and the sale are not spend');
 assert.ok(!d.topSuppliers.some(s=>s.name==='Lácteos Norte SL'));
 const o=a.computeOverview(own);
 assert.deepEqual(o.totals,{ingresos:671,gastos:55.5,resultado:615.5,margen:91.73});assert.equal(o.hasOwnCompany,true);
 const inc=a.computeIncome(own);
 assert.equal(inc.total,671);assert.equal(inc.invoices,3);
 assert.deepEqual(inc.customers[0],{name:'Cliente sin identificar',total:550,invoices:2});
 const marked={...own,invoices:own.invoices.map(i=>i.id==='i1'?{...i,values:{...i.values,direction:'recibida'}}:i)};
 assert.equal(a.computeIncome(marked).total,550,'«recibida» set by the person wins over the issuer');
 assert.equal(a.computeOverview(data).hasOwnCompany,false);
 assert.equal(a.buildTable(own,'empresas').rows[0].empresa,'Lácteos Norte SL','my company first');
 assert.deepEqual(a.computeDashboard(own).subcategories.map(s=>s.key),['sin_subtipo']);
 // "From my company to my company" is a misread issuer (a water bill), not a sale.
 const self={...own,companies:own.companies.map(c=>c.id==='own'?{...c,values:{...c.values,is_own_company:true}}:c)};
 assert.equal(a.computeIncome(self).invoices,2,'F1 (to «Mi Negocio», also mine) stays an expense');
});

test('products: by spend and quantity, and unit price changes for products bought at least twice',()=>{
 const more={...data,lines:[...data.lines,
  {id:'l5',values:{description:'Leche entera',quantity:'10',unit_price:'1.00',line_total:'10.00',source_ticket_date:'2026-01-05'}},
  {id:'l6',values:{description:'Leche entera',quantity:'10',unit_price:'1.20',line_total:'12.00',source_ticket_date:'2026-03-02'}}],
  relations:{...data.relations,invoice_lines:[...data.relations.invoice_lines,['i1','l5'],['i3','l6']]}};
 const p=a.computeProducts(more);
 assert.equal(p.distinct,1);assert.equal(p.bySpend[0].name,'Leche entera');assert.equal(p.bySpend[0].quantity,38);
 assert.deepEqual(p.prices.map(x=>[x.name,x.first,x.last,x.change,x.purchases]),[['Leche entera',1,1.2,20,2]]);
 assert.equal(p.suppliers,1);
});

test('numbers: only exact numeric strings count',()=>{
 assert.equal(a.num('12.50'),12.5);assert.equal(a.num('-3'),-3);assert.equal(a.num('12,50'),null);assert.equal(a.num(''),null);assert.equal(a.num(7),7);
});

test('year selector: years with spend; a calendar year (the current one up to today); the rest of the panel follows the period',()=>{
 assert.deepEqual(a.availableYears(data),[2026]);
 const y=a.computeDashboard(data,{year:2026,today:new Date('2026-05-10T12:00:00Z')});
 assert.deepEqual(y.months,['2026-01','2026-02','2026-03','2026-04','2026-05'],'stops at the current month');
 assert.equal(y.kpis.totalSpend,226.5);assert.equal(y.kpis.lastMonth,'2026-05');
 const past=a.computeDashboard(data,{year:2025,today:new Date('2026-05-10T12:00:00Z')});
 assert.equal(past.months.length,12);assert.equal(past.kpis.totalSpend,0);assert.deepEqual(past.electricity,[],'consumption filtered by the period too');
 assert.deepEqual(past.topProducts.map(p=>p.name),['Nata'],'products go by the real ticket date, even inside a 2026 invoice');
});

test('edits from Analítica: only a few fields, validated',()=>{
 const qy=load('lib/assistant/data/query.ts');const pl=load('lib/assistant/changes/plan.ts',{'@/lib/assistant/data/query':qy});
 const e=load('lib/analytics/edit.ts',{'./compute':a,'@/lib/assistant/changes/plan':pl});
 const f=[{key:'nombre',field_type:'text'},{key:'precio',field_type:'decimal'},{key:'fecha',field_type:'date'}];
 assert.deepEqual(e.editedCustomValues(f,{nombre:'a',precio:1},'precio','1.234,5'),{ok:true,values:{nombre:'a',precio:1234.5}});
 assert.deepEqual(e.editedCustomValues(f,{nombre:'a',precio:1},'precio',''),{ok:true,values:{nombre:'a'}},'empty clears');
 assert.deepEqual(e.editedCustomValues(f,{},'fecha','31/12/2026'),{ok:true,values:{fecha:'2026-12-31'}});
 assert.equal(e.editedCustomValues(f,{},'fecha','mañana').ok,false);assert.equal(e.editedCustomValues(f,{},'otra','x').ok,false);
 assert.deepEqual(e.editedValues('company',{legal_name:'D?PLOCIA',tax_identifier:'B1'},'legal_name','  D’PLOCIA   HELADOS SL '),{ok:true,values:{legal_name:'D’PLOCIA HELADOS SL',tax_identifier:'B1'}});
 assert.equal(e.editedValues('company',{},'legal_name','  ').ok,false);
 assert.deepEqual(e.editedValues('company',{},'is_own_company',true).values,{is_own_company:true});
 assert.deepEqual(e.editedValues('company',{legal_name:'CÁDIZ DESARROLLO PATRIMONIAL SL'},'trade_name',' La Oveja  Negra ').values,{legal_name:'CÁDIZ DESARROLLO PATRIMONIAL SL',trade_name:'La Oveja Negra'});
 assert.deepEqual(e.editedValues('company',{legal_name:'X',trade_name:'Y'},'trade_name','').values,{legal_name:'X'},'an empty alias is removed');
 assert.equal(e.editedValues('company',{},'is_own_company','yes').ok,false);
 assert.equal(e.editedValues('invoice',{},'direction','emitida').values.direction,'emitida');
 assert.equal(e.editedValues('invoice',{},'direction','otra').ok,false);
 assert.equal(e.editedValues('invoice',{},'expense_category','servicios').ok,true);
 assert.equal(e.editedValues('invoice',{},'total_amount','1').ok,false,'amounts are not edited here');
 assert.equal(e.editedValues('company',{},'tax_identifier','B2').ok,false,'nor identifiers');
});

test('review: invoices whose lines add up to exactly twice the net, in pairs',()=>{
 const dup={...data,lines:[...data.lines,{id:'d1',values:{description:'Cono',line_total:'51.80'}},{id:'d2',values:{description:'Cono',line_total:'51.80'}}],
  invoices:[...data.invoices,{id:'i9',values:{invoice_number:'000831',issue_date:'2026-04-30',net_amount:'51.80',total_amount:'62.68'}}],
  relations:{...data.relations,invoice_lines:[...data.relations.invoice_lines,['i9','d1'],['i9','d2']]}};
 const issues=a.duplicatedLineIssues(dup);
 assert.deepEqual(issues.map(i=>[i.numero,i.sumaLineas,i.quitar]),[['000831',103.6,['d2']]]);
 assert.equal(a.buildTable(dup,'facturas').columns.find(c=>c.key==='emisor').edit.type,'party');
 assert.deepEqual(a.companyOptions(data).map(c=>c.nombre),['Eléctrica Sur SA','Lácteos Norte SL','Mi Negocio']);
});

test('template tables: their rows sum as costs of their category, and show as a table with the document',()=>{
 const nominas={id:'T1',nombre:'Nóminas',descripcion:'',campos:[{key:'trabajador',label:'Trabajador',type:'text'},{key:'fecha_pago',label:'Fecha de pago',type:'date'},{key:'coste_empresa',label:'Coste empresa',type:'decimal'}],
  analitica:{sumar:true,categoria:'personal',importe:'coste_empresa',fecha:'fecha_pago',tercero:'trabajador'},
  rows:[{id:'n1',values:{trabajador:'María',fecha_pago:'2026-01-31',coste_empresa:'1640.10'}},{id:'n2',values:{trabajador:'Jesús',fecha_pago:'2026-03-31',coste_empresa:'1000'}},{id:'n3',values:{trabajador:'X',coste_empresa:'5'}}]};
 const iva={...nominas,id:'T2',nombre:'IVA',analitica:{...nominas.analitica,sumar:false},rows:[{id:'v1',values:{fecha_pago:'2026-01-20',coste_empresa:'999'}}]};
 const withT={...data,templates:[nominas,iva],documents:{n1:{fileId:'F-N1',fileName:'nomina.pdf'}}};
 const d=a.computeDashboard(withT);
 assert.equal(d.spend[0].values.personal,1640.1);assert.equal(d.spend[2].values.personal,1000);
 assert.equal(d.kpis.totalSpend,226.5+2640.1,'a row without date does not count; a table not marked «sumar» neither');
 assert.ok(d.categories.includes('personal'));assert.deepEqual(d.subcategories.find(s=>s.key==='plantilla:T1'),{key:'plantilla:T1',label:'Nóminas',category:'personal',total:2640.1,invoices:2});
 assert.equal(a.computeOverview(withT).totals.gastos,226.5+500+2640.1-500,'overview adds them to expenses (the sale stays income)');
 const t=a.buildTable(withT,'plantilla:T1');
 assert.equal(t.label,'Nóminas');assert.deepEqual(t.columns.map(c=>[c.key,c.kind]),[['trabajador','text'],['fecha_pago','date'],['coste_empresa','money'],['documento','document']]);
 assert.deepEqual(t.rows[0],{_id:'n2',_rev:null,trabajador:'Jesús',fecha_pago:'2026-03-31',coste_empresa:1000,documento:null},'newest first');
 assert.equal(t.rows.find(r=>r.trabajador==='María').documento,'F-N1');
});

test('catálogo de productos: su resumen de compras se ve en vivo y no se edita a mano', () => {
  const row=(id,values)=>({id,values});
  const d={companies:[row('s',{legal_name:'Proveedor S.L.'})],invoices:[row('f1',{issue_date:'2026-09-01'})],
    lines:[row('l1',{description:'AZUCAR S/25 KGS.',quantity:'1',unit_price:'38.60',line_total:'38.60'})],
    supplies:[],consumption:[],telecom:[],relations:{invoice_lines:[['f1','l1']],invoice_issuer:[['s','f1']],invoice_customer:[],invoice_supply_point:[],invoice_energy_consumption:[],supply_point_holder:[]},
    custom:[{typeId:'t',typeKey:'catalogo',nombre:'Catálogo',descripcion:'',titulo:'producto',
      campos:[{key:'producto',label:'Producto',type:'text'},{key:'envase',label:'Envase',type:'decimal'},{key:'unidad',label:'Unidad',type:'text'},{key:'precio_envase',label:'Precio envase',type:'decimal'},{key:'estado',label:'Estado',type:'text'}],
      rows:[row('p',{producto:'AZUCAR S/25 KGS.',envase:25,unidad:'Kg',precio_envase:1.54,estado:'Revisar'})]}],
    links:[{from:'compras',columna:'cat',nombre:'Producto',to:'tabla:catalogo',relationId:'r',relationKey:'r',completar:false,pairs:[['l1','p']]}]};
  const t=a.buildTable(d,'tabla:catalogo');
  assert.equal(t.rows[0].precio_envase,38.6); assert.equal(t.rows[0].estado,'OK'); assert.equal(t.rows[0].envase,25);
  assert.equal(t.columns.find(c=>c.key==='precio_envase').edit,undefined); assert.ok(t.columns.find(c=>c.key==='envase').edit);
});

test('catálogo: cada producto trae su historial de compras, sus avisos y las columnas que faltan', () => {
  const row=(id,values)=>({id,values});
  const d={companies:[row('s',{legal_name:'Proveedor S.L.'})],
    invoices:[row('f1',{issue_date:'2026-08-01',invoice_number:'A-1'}),row('f2',{issue_date:'2026-09-01',invoice_number:'A-2'})],
    lines:[row('l1',{description:'AZUCAR S/25 KGS.',quantity:'1',unit_price:'38.60',line_total:'38.60'}),
      row('l2',{description:'AZUCAR S/25 KGS.',quantity:'1',unit_price:'40.00',line_total:'40.00'})],
    supplies:[],consumption:[],telecom:[],relations:{invoice_lines:[['f1','l1'],['f2','l2']],invoice_issuer:[['s','f1'],['s','f2']],invoice_customer:[],invoice_supply_point:[],invoice_energy_consumption:[],supply_point_holder:[]},
    custom:[{typeId:'t',typeKey:'catalogo',nombre:'Catálogo',descripcion:'',titulo:'producto',
      campos:[{key:'producto',label:'Producto',type:'text'},{key:'alias',label:'Alias',type:'text'},{key:'envase',label:'Envase',type:'decimal'}],
      rows:[row('p',{producto:'AZUCAR S/25 KGS.',alias:'Azúcar',envase:25})]}],
    links:[{from:'compras',columna:'cat',nombre:'Producto',to:'tabla:catalogo',relationId:'r',relationKey:'r',completar:false,pairs:[['l1','p'],['l2','p']]}]};
  const t=a.buildTable(d,'tabla:catalogo');
  const aviso=t.columns.find(c=>c.key==='aviso');
  assert.ok(aviso&&aviso.multi&&!aviso.edit,'aviso is a virtual, multi-valued column');
  assert.ok(t.columns.find(c=>c.key==='dto_pct')); assert.ok(t.columns.find(c=>c.key==='ultima_factura'));
  const h=t.history.p;
  assert.equal(h.length,2); assert.equal(h[0].fecha,'2026-09-01','newest first');
  assert.equal(h[0].cambio,true,'price change is flagged'); assert.equal(h[1].cambio,false);
  assert.equal(h[0].importe,40); assert.equal(h[0].factura,'A-2');
  const c=a.buildTable(d,'compras');
  assert.equal(c.rows[0].alias,'Azúcar'); assert.ok(c.columns.find(x=>x.key==='importe_iva'));
});

test('el catálogo manda: su envase, unidad e IVA valen para todas las compras del producto', () => {
  const row=(id,values)=>({id,values});
  const d={companies:[row('s',{legal_name:'Proveedor S.L.'})],invoices:[row('f1',{issue_date:'2026-09-01'})],
    // The invoice read 10 per pack and no amount without VAT; the catalog says 200 units and 21 %.
    lines:[row('l1',{description:'SERVILLETAS 200UDS',quantity:'2',unit_price:'3.00',line_total_with_tax:'7.26',package_content:'10',package_unit:'ud',tax_rate:'10'})],
    supplies:[],consumption:[],telecom:[],relations:{invoice_lines:[['f1','l1']],invoice_issuer:[['s','f1']],invoice_customer:[],invoice_supply_point:[],invoice_energy_consumption:[],supply_point_holder:[]},
    custom:[{typeId:'t',typeKey:'catalogo',nombre:'Catálogo',descripcion:'',titulo:'producto',
      campos:[{key:'producto',label:'Producto',type:'text'},{key:'envase',label:'Envase',type:'decimal'},{key:'unidad',label:'Unidad',type:'text'},{key:'iva',label:'IVA %',type:'decimal'}],
      rows:[row('p',{producto:'SERVILLETAS 200UDS',envase:200,unidad:'1',iva:21})]}],
    links:[{from:'compras',columna:'cat',nombre:'Producto',to:'tabla:catalogo',relationId:'r',relationKey:'r',completar:false,pairs:[['l1','p']]}]};
  const c=a.buildTable(d,'compras').rows[0];
  assert.equal(c.iva,21); assert.equal(c.envase,'200 ud'); assert.equal(c.importe,6,'7,26 € with 21 % VAT');
  assert.equal(c.cantidad_real,400); assert.equal(c.precio_final,0.015,'6 € ÷ 400 servilletas');
});

test('productos comprados: what the quantity and the tariff price measure, read or deduced from how the line adds up',()=>{
 const rules=load('lib/purchases/rules.ts');
 const line=(id,o)=>({id,grupo:id,factura:'f',fecha:null,proveedor:null,producto:id,documento:null,descuentoPct:null,envaseLeido:true,descuento:null,iva:10,unidad:null,importeConIva:null,importeSinIvaLeido:null,importeIvaLeido:null,...o});
 const lines=[
  line('saco',{cantidad:1,precio:1.93,importe:38.6,descuentoPct:20,envase:25,unidadEnvase:'Kg'}),   // 1 sack of 25 kg at 1,93 €/kg −20 %
  line('cubo',{cantidad:5,precio:24.9,importe:249,descuentoPct:20,envase:2.5,unidadEnvase:'Kg'}),  // 5 tubs of 2,5 kg at 24,90 €/kg −20 %
  line('caja',{cantidad:1,precio:39.47,importe:29.6,descuentoPct:25,envase:252,unidadEnvase:'ud'}), // 1 box of 252 at 39,47 €/box −25 %
  line('kilos',{cantidad:12.5,precio:49.8,importe:249,envase:2.5,unidadEnvase:'Kg'}),               // 12,5 kg at 49,80 €/tub
  line('regalo',{cantidad:1,precio:0,importe:0,envase:2.5,unidadEnvase:'Kg'}),
 ];
 const n=rules.normalizeLines(lines);
 const u=id=>a.lineUnits(null,lines.find(l=>l.id===id),n.get(id));
 assert.deepEqual(u('saco'),{unidad:'envase',precio_por:'Kg'});
 assert.deepEqual(u('cubo'),{unidad:'envase',precio_por:'Kg'});
 assert.equal(n.get('cubo').precio_final,19.92,'the real cost is per kilo');
 assert.deepEqual(u('caja'),{unidad:'envase',precio_por:'envase'});
 assert.deepEqual(u('kilos'),{unidad:'Kg',precio_por:'envase'});
 assert.deepEqual(u('regalo'),{unidad:'envase',precio_por:null});
 assert.deepEqual(a.lineUnits('KG',lines[0],n.get('saco')),{unidad:'Kg',precio_por:'Kg'},'a unit read on the invoice wins');
});

test('suministros: one row per bill from invoices, and from bank charges only when the bill is not uploaded',()=>{
 const tpl={id:'t',nombre:'Movimientos bancarios',descripcion:'',campos:[{key:'fecha_operacion',label:'Fecha',type:'date'},{key:'concepto_completo',label:'Concepto',type:'text'},{key:'importe',label:'Importe',type:'decimal'}],
  analitica:{sumar:true,categoria:'servicios',importe:'importe',fecha:'fecha_operacion',tercero:null},
  rows:[row('m1',{fecha_operacion:'2026-02-05',concepto_completo:'RECIBO ELECTRICA SUR SA',importe:'-60.50'}),   // pays F2: not a second bill
        row('m2',{fecha_operacion:'2026-02-10',concepto_completo:'ADEUDO RECIBO EMASESA 0045',importe:'-31.20'}),  // water, no invoice uploaded
        row('m3',{fecha_operacion:'2026-02-12',concepto_completo:'RECIBO MOVISTAR',importe:'-38.00'}),
        row('m4',{fecha_operacion:'2026-02-12',concepto_completo:'COBRO TARIFA PLANA',importe:'-5.00'}),           // not a supply
        row('m5',{fecha_operacion:'2026-02-13',concepto_completo:'DEVOLUCION ENDESA',importe:'12.00'})]};          // a refund, not a charge
 const d={...data,invoices:data.invoices.map(i=>i.id==='i2'?{...i,values:{...i.values,period_start:'2025-12-16',expense_subcategory:'electricidad'}}:i),templates:[tpl]};
 const rows=sup.supplyBills(d);
 assert.deepEqual(rows.map(r=>[r.id,r.origen,r.tipo,r.total]),[['m3','Banco','Teléfono e internet',38],['m2','Banco','Agua',31.2],['i2','Factura','Luz',60.5]]);
 const f=rows.find(r=>r.id==='i2');
 assert.equal(f.pagado,'2026-02-05','the bank charge marks the invoice as paid');
 assert.equal(f.dias,30);assert.equal(f.coste_dia,2.02,'total ÷ days');
 assert.equal(sup.supplyKind('telecomunicaciones'),'Teléfono e internet');assert.equal(sup.supplyKind('Aguas de Cádiz'),'Agua');assert.equal(sup.supplyKind('Compra Mercadona'),null);
 const t=a.buildTable(d,'suministros');
 assert.equal(t.rows.find(r=>r._id==='m2')._rev,null,'bank charges are not edited here');
 assert.equal(t.rows.find(r=>r._id==='i2')._type,'invoice');
 assert.deepEqual(t.columns.slice(0,5).map(c=>c.label),['Nº factura / concepto','Empresa','Tipo','Fecha emisión','Fecha cobro'],'identifier first, then company, type and dates');
 assert.equal(t.rows.find(r=>r._id==='i2').periodo,'16/12/2025 – 15/01/2026');
 assert.deepEqual(['emision','cobro'].map(k=>t.rows.find(r=>r._id==='i2')[k]),['2026-01-20','2026-02-05'],'issued and charged');
 assert.deepEqual(['numero','emision','cobro'].map(k=>t.rows.find(r=>r._id==='m2')[k]),['ADEUDO RECIBO EMASESA 0045',null,'2026-02-10'],'a bank charge: its concept, no issue date');
});

test('productos comprados: total quantity with its unit first, packs and size after, and why a line needs a look',()=>{
 const rules=load('lib/purchases/rules.ts');
 const line=(id,o)=>({id,grupo:o.grupo??id,factura:'f',fecha:null,proveedor:null,producto:id,documento:null,descuentoPct:null,envaseLeido:true,descuento:null,iva:10,unidad:null,importeConIva:null,importeSinIvaLeido:null,importeIvaLeido:null,...o});
 const lines=[
  line('leche',{cantidad:3,precio:1.02,importe:30.6,envase:10,unidadEnvase:'L'}),                   // 3 boxes of 10 L at 1,02 €/L
  line('saco',{cantidad:1,precio:1.93,importe:38.6,descuentoPct:20,envase:25,unidadEnvase:'Kg'}),    // 1 sack of 25 kg
  line('kilos',{cantidad:12.5,precio:49.8,importe:249,envase:2.5,unidadEnvase:'Kg'}),                // 12,5 kg at 49,80 €/tub
  line('suelto',{cantidad:2,precio:3,importe:6,envase:null,unidadEnvase:null}),                       // size unknown
  line('n1',{grupo:'nata',cantidad:6,precio:3.74,importe:22.44,envase:1,unidadEnvase:'L'}),
  line('n2',{grupo:'nata',cantidad:6,precio:3.74,importe:22.44,envase:1,unidadEnvase:'L'}),
  line('n3',{grupo:'nata',cantidad:6,precio:7.5,importe:45,envase:1,unidadEnvase:'L'}),              // twice the usual price
  line('regalo',{grupo:'nata',cantidad:1,precio:0,importe:0,envase:1,unidadEnvase:'L'}),             // a free bottle
  line('limon',{grupo:'limon',cantidad:5,precio:13.35,importe:66.75,descuentoPct:20,envase:1.25,unidadEnvase:'Kg'}), // 20 % printed, not taken off
 ];
 const n=rules.normalizeLines(lines);
 const p=pa.packCells(lines,n,id=>lines.find(l=>l.id===id).importe);
 const v=id=>{const x=p.get(id);return [x.cantidad,x.ud,x.envases,x.tamano,x.precio_envase,x.precio_ud,x.revisar];};
 assert.deepEqual([p.get('saco').precio_unitario,p.get('saco').dto_pct,p.get('saco').precio_ud],[1.93,20,1.544],'unit price before and after the discount');
 assert.deepEqual(v('leche'),[30,'L',3,'10 L',10.2,1.02,null]);assert.equal(p.get('leche').dto_pct,0,'no discount: 0, not empty');
 assert.deepEqual(v('saco'),[25,'kg',1,'25 kg',38.6,1.544,null]);
 assert.deepEqual(v('kilos'),[12.5,'kg',5,'2,5 kg',49.8,19.92,null]);
 assert.deepEqual(v('suelto'),[2,'ud',2,null,3,3,null],'no size: counted in units, not flagged');
 assert.deepEqual(['precio_unitario','dto_pct','precio_ud','revisar'].map(k=>p.get('regalo')[k]),[3.74,100,0,null],'a gift: usual price, 100 % off');
 assert.equal(p.get('n3').revisar,'Precio raro');assert.equal(p.get('n1').revisar,null);
 assert.equal(p.get('limon').revisar,'Dto. no aplicado');assert.equal(p.get('saco').revisar,null,'a discount taken off is not flagged');
});

test('catálogo: lista de precios (producto, envase, precio unitario…); el descuento solo cuenta si es habitual', () => {
  const row=(id,values)=>({id,values});
  const line=(id,price,dto)=>row(id,{description:'AZUCAR S/25 KGS.',quantity:'1',unit_price:String(price),discount_percent:dto,line_total:String(Math.round(price*25*(1-(dto||0)/100)*100)/100),package_count:1,package_content:25,package_unit:'kg'});
  const base=(lines)=>({companies:[row('s',{legal_name:'Proveedor S.L.'})],invoices:lines.map((l,i)=>row('f'+i,{issue_date:`2026-0${i+3}-01`})),lines,
    supplies:[],consumption:[],telecom:[],relations:{invoice_lines:lines.map((l,i)=>['f'+i,l.id]),invoice_issuer:lines.map((l,i)=>['s','f'+i]),invoice_customer:[],invoice_supply_point:[],invoice_energy_consumption:[],supply_point_holder:[]},
    custom:[{typeId:'t',typeKey:'catalogo',nombre:'Catálogo',descripcion:'',titulo:'producto',
      campos:[{key:'producto',label:'Producto',type:'text'},{key:'envase',label:'Contenido del envase',type:'decimal'},{key:'unidad',label:'Unidad (L, Kg)',type:'text'},{key:'compras',label:'Compras',type:'integer'}],
      rows:[row('p',{producto:'AZUCAR S/25 KGS.',envase:25,unidad:'Kg'})]}],
    links:[{from:'compras',columna:'cat',nombre:'Producto',to:'tabla:catalogo',relationId:'r',relationKey:'r',completar:false,pairs:lines.map(l=>[l.id,'p'])}]});
  const always=a.buildTable(base([line('a',1.93,20),line('b',1.93,20),line('c',1.93,20)]),'tabla:catalogo');
  assert.equal(always.rows[0].precio_unitario,1.544,'habitual discount: the real price');
  assert.deepEqual(always.columns.filter(c=>!c.defaultHidden).map(c=>c.label),['Producto','Fecha','Envases','Cantidad (contenido del envase)','Cantidad total','Ud.','Precio Ud. (sin IVA)','Dto %','Precio Ud. final (con dto. y sin IVA)','Documento','Revisar']);
  assert.equal(always.columns.find(c=>c.key==='compras').defaultHidden,true);
  assert.deepEqual(['ud_envase','envases_total','cantidad_total','precio_ud_tarifa','dto_pct','precio_ud_final','ultima_compra'].map(k=>always.rows[0][k]),['kg',3,75,1.93,20,1.544,'2026-05-01']);
  const once=a.buildTable(base([line('a',1.93,0),line('b',1.93,0),line('c',1.93,20)]),'tabla:catalogo');
  assert.equal(once.rows[0].precio_unitario,1.93,'a one-off offer does not lower the catalog price');
});
