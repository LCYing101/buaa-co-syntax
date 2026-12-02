'use strict';
// Independent lightweight editor parser. No compiler/Ctags process is needed
// for completion; tolerate unfinished expressions and use unsaved documents.
var fs = require('fs'), path = require('path'), engine = require('./engine'), decode = require('./rules').decode;
var declaration = ['input','output','inout','wire','reg','logic','integer','int','genvar','parameter','localparam'];
var types = declaration.concat(['signed','unsigned','bit','byte','shortint','longint','time','real','realtime','var','automatic','static']);
function lex(text) {
    // Keep offsets intact while excluding directive bodies from declarations.
    text=text.replace(/^[ \t]*`(?:define|undef|timescale|include|ifdef|ifndef|elsif|else|endif|default_nettype|resetall)\b[^\r\n]*/gm,function(s){return s.replace(/[^\r\n]/g,' ');});
    var tokens=[], ignored=[], re=/\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*(?:"|$)|\\[^\s]+|[a-zA-Z_$][\w$]*|(?:\d[\d_]*)?'[sS]?[bBoOdDhH][\da-fA-F_xXzZ?]+|\d[\d_]*|[^\s]/g, m;
    while ((m=re.exec(text))) {
        var t={text:m[0],start:m.index,end:re.lastIndex};
        if (/^(\/\/|\/\*|")/.test(t.text)) { ignored.push(t); if(t.text[0]==='"') {tokens.push(t);} }
        else {tokens.push(t);}
    }
    return {tokens:tokens,ignored:ignored};
}
function id(t) {return t && /^[a-zA-Z_][\w$]*$/.test(t.text);}
function close(tokens,start) {
    var pairs={'(':')','[':']','{':'}'}, end=pairs[tokens[start] && tokens[start].text], stack=[];
    if(!end){return -1;}
    for(var i=start;i<tokens.length;i++) {
        var t=tokens[i].text;
        if(pairs[t]) {stack.push(pairs[t]);} else if(t===stack[stack.length-1]) {stack.pop(); if(!stack.length){return i;}}
    }
    return -1;
}
function split(tokens) {
    var parts=[],start=0;
    for(var i=0;i<tokens.length;i++) {
        if(['(','[','{'].indexOf(tokens[i].text)>=0){var end=close(tokens,i); if(end>=0){i=end;} else {break;}}
        else if(tokens[i].text===','){parts.push(tokens.slice(start,i));start=i+1;}
    }
    parts.push(tokens.slice(start)); return parts;
}
function declarations(tokens, initial) {
    var result=[], inherited=initial || {};
    split(tokens).forEach(function(part){
        var i=0,kind=inherited.kind,direction=inherited.direction,width=inherited.width || '';
        if(!part.length){return;}
        var hasType=false;
        while(part[i] && types.indexOf(part[i].text)>=0) {
            var t=part[i++].text;hasType=true;
            if(declaration.indexOf(t)>=0 && ['wire','reg','logic'].indexOf(t)<0 && (['parameter','localparam'].indexOf(kind)<0 || ['parameter','localparam'].indexOf(t)>=0)){kind=t;}
            if(['input','output','inout'].indexOf(t)>=0){direction=t;kind=t;}
            if(['reg','wire','logic'].indexOf(t)>=0 && !direction){kind=t;}
        }
        if(hasType){width='';}
        if(part[i] && part[i].text==='['){var end=close(part,i);if(end<0){return;}width=part.slice(i,end+1).map(function(t){return t.text;}).join('');i=end+1;}
        if(!id(part[i]) || types.indexOf(part[i].text)>=0){return;}
        var name=part[i++].text, eq=part.findIndex(function(t){return t.text==='=';});
        result.push({name:name,kind:kind || 'wire',direction:direction,width:width,value:eq>=0?part.slice(eq+1).map(function(t){return t.text;}).join(''):''});
        inherited={kind:kind,direction:direction,width:width};
    });
    return result;
}
function parse(text,file) {
    var scan=lex(text), tokens=scan.tokens, modules=[];
    for(var i=0;i<tokens.length;i++) {
        if(tokens[i].text!=='module'){continue;}
        var start=tokens[i].start,n=i+1;
        if(tokens[n] && ['automatic','static'].indexOf(tokens[n].text)>=0){n++;}
        if(!id(tokens[n])){continue;}
        var mod={name:tokens[n++].text,file:file,start:start,end:text.length,ports:[],parameters:[],symbols:[],tokens:[]}, stop=n;
        while(stop<tokens.length && tokens[stop].text!=='endmodule' && tokens[stop].text!=='module'){stop++;}
        mod.end=stop<tokens.length?tokens[stop].end:text.length+1;
        var byName={};
        function add(symbol){
            if(byName[symbol.name]){var direction=byName[symbol.name].direction;Object.assign(byName[symbol.name],symbol);if(direction && !symbol.direction){byName[symbol.name].direction=direction;}}else{byName[symbol.name]=symbol;mod.symbols.push(symbol);}
        }
        if(tokens[n] && tokens[n].text==='#' && tokens[n+1] && tokens[n+1].text==='('){
            var paramEnd=close(tokens,n+1);
            if(paramEnd>=0){declarations(tokens.slice(n+2,paramEnd),{kind:'parameter'}).forEach(add);n=paramEnd+1;}
        }
        var portNames=[],headerEnd=n;
        if(tokens[n] && tokens[n].text==='('){
            var portEnd=close(tokens,n);
            if(portEnd>=0){
                declarations(tokens.slice(n+1,portEnd)).forEach(function(s){portNames.push(s.name);if(s.direction){add(s);}});
                n=portEnd+1;headerEnd=n;
            }
        }
        mod.headerEnd=tokens[headerEnd]?tokens[headerEnd].end:start;
        for(var j=n;j<stop;j++){
            if(['function','task'].indexOf(tokens[j].text)>=0){var tail=tokens[j].text==='function'?'endfunction':'endtask';while(j<stop && tokens[j].text!==tail){j++;}continue;}
            if(declaration.indexOf(tokens[j].text)<0){continue;}
            var declStart=j;
            while(j<stop && tokens[j].text!==';'){
                if(['(','[','{'].indexOf(tokens[j].text)>=0){var groupEnd=close(tokens,j);if(groupEnd>=0){j=groupEnd;}}
                j++;
            }
            declarations(tokens.slice(declStart,j)).forEach(add);
        }
        mod.ports=portNames.map(function(name){return byName[name];}).filter(function(s){return s && s.direction;});
        mod.symbols.forEach(function(s){if(s.direction && !mod.ports.some(function(p){return p.name===s.name;})){mod.ports.push(s);}if(s.kind==='parameter'){mod.parameters.push(s);}});
        mod.tokens=tokens.filter(function(t){return t.start>=start && t.start<mod.end;});
        modules.push(mod);i=stop-1;
    }
    return {modules:modules,ignored:scan.ignored,tokens:tokens};
}
function instanceContext(tokens,offset,modules) {
    var active=tokens.filter(function(t){return t.start<offset;}),stack=[];
    active.forEach(function(t,i){if(t.text==='('){stack.push(i);}else if(t.text===')'){stack.pop();}});
    var open=stack[stack.length-1]; if(open===undefined){return null;}
    var index=open-1,parameters=false,name;
    if(active[index] && active[index].text==='#'){parameters=true;name=active[index-1] && active[index-1].text;}
    else if(id(active[index])){
        index--;if(active[index] && active[index].text===')'){
            var d=1;index--;while(index>=0 && d){if(active[index].text===')'){d++;}if(active[index].text==='('){d--;}index--;}
            if(active[index] && active[index].text==='#'){index--;}
        }
        name=active[index] && active[index].text;
    }
    var target=modules.filter(function(m){return m.name===name;});
    if(target.length!==1){return null;}
    var list=active.slice(open+1), last=list[list.length-1],prev=list[list.length-2];
    if(last && last.text!==',' && last.text!=='.' && !(id(last) && prev && prev.text==='.') && last.end<=offset){return null;}
    var used={};for(var i=0;i<list.length-2;i++){if(list[i].text==='.' && id(list[i+1]) && list[i+2].text==='('){used[list[i+1].text]=true;}}
    return {module:target[0],parameters:parameters,used:used,dot:!!last && (last.text==='.' || !!prev && prev.text==='.')};
}
function escapeSnippet(s){return String(s).replace(/[\\$}]/g,'\\$&');}
function snippet(mod,host,parameters){
    var index=1,names={};(host?host.symbols:[]).forEach(function(s){names[s.name]=true;});
    var occupied=host?host.tokens.map(function(t){return t.text;}):[],instance='u_'+mod.name,suffix=2;
    while(occupied.indexOf(instance)>=0){instance='u_'+mod.name+'_'+suffix++;}
    var text=escapeSnippet(mod.name);
    if(parameters && mod.parameters.length){
        text+=' #(\n'+mod.parameters.map(function(p){var value=/^[\d'\s_a-fA-FbBoOdDhHxXzZ?+*/()<>|&~^-]+$/.test(p.value)?p.value:'';return '    .'+escapeSnippet(p.name)+'(${'+index+++':'+escapeSnippet(value)+'})';}).join(',\n')+'\n)';
    }
    text+=' ${'+index+++':'+escapeSnippet(instance)+'} (\n';
    text+=mod.ports.map(function(p){return '    .'+escapeSnippet(p.name)+'(${'+index+++':'+(names[p.name]?escapeSnippet(p.name):'')+'})';}).join(',\n');
    return text+'\n);$0';
}
function proposals(text,offset,file,projectModules,options){
    options=options || {};var scan=parse(text,file);
    if(scan.ignored.some(function(t){return offset>t.start && (offset<t.end || offset===t.end && !/\*\/$|"$/.test(t.text));})){return [];}
    var current=scan.modules.filter(function(m){return offset>=m.start && offset<m.end;})[0];
    var modules=(projectModules || []).filter(function(m){return engine.key(m.file)!==engine.key(file);}).concat(scan.modules);
    var context=instanceContext(scan.tokens,offset,modules),items=[];
    if(context && options.modules!==false){
        var connectionSymbols=current?current.symbols.map(function(s){return s.name;}):[];
        (context.parameters?context.module.parameters:context.module.ports).forEach(function(p){
            if(context.used[p.name]){return;}
            items.push({label:p.name,kind:'field',detail:(p.direction || p.kind)+' '+p.width+' — '+context.module.name,insert:(context.dot?'':'.')+escapeSnippet(p.name)+'(${1:'+(connectionSymbols.indexOf(p.name)>=0?escapeSnippet(p.name):'')+'})',snippet:true});
        });return items;
    }
    if(options.signals!==false && current){current.symbols.forEach(function(s){items.push({label:s.name,kind:s.kind==='parameter'||s.kind==='localparam'?'constant':'variable',detail:'BUAA-CO-VerilogSyntax · '+s.kind+' '+s.width+(s.value?' = '+s.value:''),insert:s.name});});}
    var line=text.slice(text.lastIndexOf('\n',offset-1)+1,offset);
    if(options.modules!==false && current && offset>current.headerEnd && /^\s*[a-zA-Z_][\w$]*\s*$|^\s*$/.test(line)){
        var counts={};modules.forEach(function(m){counts[m.name]=(counts[m.name]||0)+1;});
        modules.forEach(function(m){if(m.name===current.name || counts[m.name]!==1){return;}
            items.push({label:m.name,kind:'module',detail:'BUAA-CO-VerilogSyntax · 实例化 '+m.name+'（'+m.ports.length+' 个端口）',insert:snippet(m,current,false),snippet:true});
            if(m.parameters.length){items.push({label:m.name+' #(...)',filter:m.name,kind:'module',detail:'BUAA-CO-VerilogSyntax · 实例化并覆盖参数',insert:snippet(m,current,true),snippet:true});}
        });
    }
    return items;
}
function register(vscode,context){
    var cache={};
    var provider={provideCompletionItems:function(document,position,cancellation){
        var folder=vscode.workspace.getWorkspaceFolder(document.uri),c=vscode.workspace.getConfiguration('p4Syntax',document.uri);
        var options={signals:c.get('completion.signals',true),modules:c.get('completion.modules',true)};
        if(!options.signals && !options.modules){return [];}
        var projectModules=[],open={};
        vscode.workspace.textDocuments.forEach(function(d){if(d.uri.scheme==='file'){open[engine.key(d.uri.fsPath)]=d;}});
        if(folder && options.modules){
            try{
                var files=engine.collectSources(folder.uri.fsPath,c.get('sourceDirectories',['src'])).files;
                files.forEach(function(file){
                    if(cancellation.isCancellationRequested){return;}
                    var key=engine.key(file),doc=open[key],stat=fs.statSync(file),stamp=doc?'doc:'+doc.version:stat.mtimeMs+':'+stat.size;
                    if(!cache[key] || cache[key].stamp!==stamp || cache[key].document!==doc){cache[key]={stamp:stamp,document:doc,modules:parse(doc?doc.getText():decode(fs.readFileSync(file)),file).modules};}
                    projectModules=projectModules.concat(cache[key].modules);
                });
                // Drop deleted/other-project entries; results are always scoped
                // to this workspace folder, so independent exams cannot mix.
                if(Object.keys(cache).length>256){cache={};}
            }catch(e){ /* Current-document completion remains available. */ }
        }
        if(cancellation.isCancellationRequested){return [];}
        var range=document.getWordRangeAtPosition(position,/[a-zA-Z_][\w$]*/);
        return proposals(document.getText(),document.offsetAt(position),document.uri.fsPath,projectModules,options).map(function(p){
            var kind=p.kind==='module'?vscode.CompletionItemKind.Snippet:p.kind==='constant'?vscode.CompletionItemKind.Constant:p.kind==='field'?vscode.CompletionItemKind.Field:vscode.CompletionItemKind.Variable;
            var item=new vscode.CompletionItem(p.label,kind);item.detail=p.detail;item.insertText=p.snippet?new vscode.SnippetString(p.insert):p.insert;
            item.range=range || new vscode.Range(position,position);item.filterText=p.filter || p.label;return item;
        });
    }};
    context.subscriptions.push(vscode.languages.registerCompletionItemProvider([{language:'verilog',scheme:'file'},{language:'systemverilog',scheme:'file'}],provider,'.'));
}
module.exports={parse:parse,proposals:proposals,snippet:snippet,register:register};
