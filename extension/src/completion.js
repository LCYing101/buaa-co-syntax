'use strict';
// Independent lightweight editor parser. No compiler/Ctags process is needed
// for completion; tolerate unfinished expressions and use unsaved documents.
var fs = require('fs'), path = require('path'), engine = require('./engine'), decode = require('./rules').decode;
var p7 = require('./p7-symbols');
var declaration = ['input','output','inout','wire','reg','logic','integer','int','genvar','parameter','localparam'];
var types = declaration.concat(['signed','unsigned','bit','byte','shortint','longint','time','real','realtime','var','automatic','static']);
function lex(text) {
    var tokens=[], ignored=[], directives=[], comments=[];
    var re=/\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\])*(?:"|$)|\x60(?:define|undef|timescale|include|ifdef|ifndef|elsif|else|endif|default_nettype|resetall)\b(?:\\\r?\n|[^\r\n])*|\\[^\s]+|[a-zA-Z_$][\w$]*|(?:\d[\d_]*)?'[sS]?[bBoOdDhH][\da-fA-F_xXzZ?]+|'[01xXzZ]|\d[\d_]*|[^\s]/g, m;
    while ((m=re.exec(text))) {
        var t={text:m[0],start:m.index,end:re.lastIndex};
        if (/^\/[/*]/.test(t.text)) {
            comments.push(t); ignored.push(t);
        } else if (t.text[0]==='"') {
            ignored.push(t); tokens.push(t);
        } else if (/^\x60\w/.test(t.text)) {
            directives.push(t); ignored.push(t);
        } else {
            tokens.push(t);
        }
    }
    var source = { text: text, comments: comments };
    tokens.forEach(function (token) { token.source = source; });
    return {tokens:tokens,ignored:ignored,directives:directives};
}

function expand(text, file, readInclude, defines, activeFiles) {
    var scan = lex(text);
    var branches = [], active = true, tokens = [], localTokens = [], cursor = 0;
    scan.directives.forEach(function (token) {
        while (cursor < scan.tokens.length && scan.tokens[cursor].start < token.start) {
            if (active) { tokens.push(scan.tokens[cursor]); localTokens.push(scan.tokens[cursor]); }
            cursor++;
        }
        var directive = /^\x60(\w+)[ \t]*(.*)/.exec(token.text);
        var name = (/^[\w$]+/.exec(directive[2]) || [])[0];
        switch (directive[1]) {
        case 'ifdef':
        case 'ifndef':
            var condition = defines.has(name) === (directive[1] === 'ifdef');
            branches.push({ parent: active, taken: condition });
            active = active && condition;
            break;
        case 'elsif':
        case 'else':
            var branch = branches[branches.length - 1];
            if (branch) {
                active = branch.parent && !branch.taken && (directive[1] === 'else' || defines.has(name));
                branch.taken = branch.taken || active;
            }
            break;
        case 'endif':
            if (branches.length) { active = branches.pop().parent; }
            break;
        case 'define':
            if (active && name) { defines.add(name); }
            break;
        case 'undef':
            if (active) { defines.delete(name); }
            break;
        case 'include':
            var quoted = /^"([^"\r\n]+)"/.exec(directive[2]);
            if (!active || !quoted || !readInclude || activeFiles.size >= 64) { break; }
            var included = readInclude(file, quoted[1]);
            if (!included) { break; }
            var key = engine.key(included.file);
            if (activeFiles.has(key)) { break; }
            activeFiles.add(key);
            expand(included.text, included.file, readInclude, defines, activeFiles).tokens.forEach(function (nested) {
                tokens.push(Object.assign({}, nested, { start: token.start, end: token.end, origin: nested.origin || nested }));
            });
            activeFiles.delete(key);
            break;
        }
    });
    if (active) {
        scan.tokens.slice(cursor).forEach(function (token) { tokens.push(token); localTokens.push(token); });
    }
    return { tokens: tokens, localTokens: localTokens, ignored: scan.ignored };
}

function definitionComment(name, last, shared) {
    var token = name.origin || name;
    var end = last.origin || last;
    var source = token.source;
    var lineStart = source.text.lastIndexOf('\n', token.start - 1) + 1;
    var lineEnd = source.text.indexOf('\n', token.end);
    if (lineEnd < 0) { lineEnd = source.text.length; }
    var comments = source.comments;
    var after = comments.find(function (comment) {
        return comment.start >= token.end && comment.start < lineEnd &&
            (end.source !== source || comment.start < end.end || /^[\s,;)]*$/.test(source.text.slice(end.end, comment.start)));
    });
    if (!after && shared) {
        var groupEnd = shared.origin || shared;
        if (groupEnd.source === source && groupEnd.end <= lineEnd && groupEnd.end >= token.end) {
            after = comments.find(function (comment) {
                return comment.start >= groupEnd.end && comment.start < lineEnd &&
                    /^[\s,;)]*$/.test(source.text.slice(groupEnd.end, comment.start));
            });
        }
    }
    var previousLineStart = lineStart ? source.text.lastIndexOf('\n', lineStart - 2) + 1 : 0;
    var previous = comments.find(function (comment) {
        if (comment.end < previousLineStart || comment.end >= lineStart) { return false; }
        var start = source.text.lastIndexOf('\n', comment.start - 1) + 1;
        return /^[ \t]*$/.test(source.text.slice(start, comment.start)) &&
            /^[ \t\r]*\n$/.test(source.text.slice(comment.end, lineStart));
    });
    var before = comments.find(function (comment) {
        return comment.start>=lineStart && comment.end<=token.start &&
            /^[ \t]*$/.test(source.text.slice(lineStart,comment.start));
    });
    return [after, before, previous].filter(Boolean).map(function (comment) {
        return comment.text.replace(/^\/\/|^\/\*+|\*\/$/g, '').split(/\r?\n/).map(function (line) {
            return line.replace(/^\s*\*+\s?/, '').trim();
        }).filter(Boolean).join('\n');
    }).find(function (description) {
        return /[\p{L}\p{N}]/u.test(description) && !/^(?:[FDEMW]|P[4567](?:\s*全局)?|P7\s*新增指令)$/i.test(description) &&
            !/^(?:input|output|inout|wire|reg|parameter|localparam)\s.*[,;]$/.test(description);
    });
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
            if(['reg','wire','logic'].indexOf(t)>=0 && !direction && !/^(parameter|localparam)$/.test(kind)){kind=t;}
        }
        if(hasType){width='';}
        while(part[i] && part[i].text==='['){var end=close(part,i);if(end<0){return;}width+=part.slice(i,end+1).map(function(t){return t.text;}).join('');i=end+1;}
        if(!id(part[i]) || types.indexOf(part[i].text)>=0){return;}
        var identifier=part[i], eq=part.findIndex(function(t){return t.text==='=';});
        result.push({name:identifier.text,kind:kind || 'wire',direction:direction,width:width,value:eq>=0?part.slice(eq+1).map(function(t){return t.text;}).join(''):'',
            description:definitionComment(identifier,part[part.length-1],tokens[tokens.length-1]), included:!!identifier.origin});
        inherited={kind:kind,direction:direction,width:width};
    });
    return result;
}
var nestedBlocks = { begin:'end', function:'endfunction', task:'endtask' };
var separateDefinitions = ['class','package','interface','checker','primitive'];
function bodyDeclarations(tokens, start, stop, allowed, add, scopes, endOffset) {
    var stack=[];
    for (var i=start; i<stop; i++) {
        var word=tokens[i].text;
        var terminator=Object.prototype.hasOwnProperty.call(nestedBlocks,word) && nestedBlocks[word];
        if (terminator && scopes) {
            var scope={ start:tokens[i].start, end:endOffset, terminator:terminator, symbols:[] };
            scopes.push(scope);
            stack.push(scope);
            continue;
        }
        if (stack.length && word===stack[stack.length-1].terminator) {
            stack.pop().end=tokens[i].end;
            continue;
        }
        if (separateDefinitions.indexOf(word)>=0 || !scopes && (word==='function' || word==='task')) {
            var tail='end'+word;
            while (i<stop && tokens[i].text!==tail) { i++; }
            continue;
        }
        if (allowed.indexOf(word)<0) { continue; }
        var first=i;
        while (i<stop && tokens[i].text!==';') {
            if (['(','[','{'].indexOf(tokens[i].text)>=0) {
                var end=close(tokens,i);
                if (end>=0) { i=end; }
            }
            i++;
        }
        declarations(tokens.slice(first,i)).forEach(function (symbol) {
            if (!stack.length) { add(symbol); }
            else { stack[stack.length-1].symbols.push(symbol); }
        });
    }
}
function parse(text,file,readInclude) {
    var scan=expand(text,file,readInclude,new Set(),new Set([engine.key(file)]));
    var tokens=scan.tokens, modules=[], fileSymbols=[], next=0;
    function collectFileSymbols(stop) {
        bodyDeclarations(tokens,next,stop,['parameter','localparam'],function (symbol) { fileSymbols.push(symbol); });
    }
    for(var i=0;i<tokens.length;i++) {
        if(tokens[i].text!=='module'){continue;}
        var start=tokens[i].start,n=i+1;
        if(tokens[n] && ['automatic','static'].indexOf(tokens[n].text)>=0){n++;}
        if(!id(tokens[n])){continue;}
        collectFileSymbols(i);
        var moduleName=tokens[n++];
        var mod={name:moduleName.text,file:file,start:start,end:text.length,ports:[],parameters:[],symbols:[],scopes:[],tokens:[],
            description:definitionComment(moduleName,moduleName)}, stop=n;
        while(stop<tokens.length && tokens[stop].text!=='endmodule' && tokens[stop].text!=='module'){stop++;}
        mod.end=stop<tokens.length?tokens[stop].end:text.length+1;
        var byName=Object.create(null);
        function add(symbol){
            var previous=byName[symbol.name];
            if(previous){
                var direction=previous.direction, description=previous.description;
                Object.assign(previous,symbol);
                previous.direction=symbol.direction || direction;
                previous.description=symbol.description || description;
            }else{byName[symbol.name]=symbol;mod.symbols.push(symbol);}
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
        bodyDeclarations(tokens,n,stop,declaration,add,mod.scopes,mod.end);
        mod.ports=portNames.map(function(name){return byName[name];}).filter(function(s){return s && s.direction;});
        mod.symbols.forEach(function(s){if(s.direction && !mod.ports.some(function(p){return p.name===s.name;})){mod.ports.push(s);}if(s.kind==='parameter'){mod.parameters.push(s);}});
        mod.tokens=tokens.filter(function(t){return t.start>=start && t.start<mod.end;});
        modules.push(mod);i=stop-1;
        next=stop<tokens.length && tokens[stop].text==='endmodule'?stop+1:stop;
    }
    collectFileSymbols(tokens.length);
    return {modules:modules,fileSymbols:fileSymbols,ignored:scan.ignored,tokens:scan.localTokens};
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
    var explicitParameters=mod.parameters.filter(function (param) { return !param.included; });
    if(parameters && explicitParameters.length){
        text+=' #(\n'+explicitParameters.map(function(p){var value=/^[\d'\s_a-fA-FbBoOdDhHxXzZ?+*/()<>|&~^-]+$/.test(p.value)?p.value:'';return '    .'+escapeSnippet(p.name)+'(${'+index+++':'+escapeSnippet(value)+'})';}).join(',\n')+'\n)';
    }
    text+=' ${'+index+++':'+escapeSnippet(instance)+'} (\n';
    text+=mod.ports.map(function(p){return '    .'+escapeSnippet(p.name)+'(${'+index+++':'+(names[p.name]?escapeSnippet(p.name):'')+'})';}).join(',\n');
    return text+'\n);$0';
}
function isConstant(symbol) { return symbol.kind==='parameter' || symbol.kind==='localparam'; }
function moduleAt(scan,offset) {
    return scan.modules.find(function (mod) { return offset>=mod.start && offset<mod.end; });
}
function visibleSymbols(scan,current,offset) {
    var scopes=current?current.scopes.filter(function (scope) { return offset>=scope.start && offset<scope.end; }):[];
    var symbols=new Map();
    scopes.reverse().map(function (scope) { return scope.symbols; })
        .concat([current?current.symbols:[],scan.fileSymbols])
        .forEach(function (scope) {
            scope.forEach(function (symbol) {
                if (!symbols.has(symbol.name)) { symbols.set(symbol.name,symbol); }
            });
        });
    return Array.from(symbols.values());
}
function proposals(text,offset,file,projectModules,options,readInclude){
    options=options || {};var scan=parse(text,file,readInclude);
    if(scan.ignored.some(function(t){return offset>t.start && (offset<t.end || offset===t.end && !/\*\/$|"$/.test(t.text));})){return [];}
    var current=moduleAt(scan,offset);
    var symbols=visibleSymbols(scan,current,offset);
    var modules=(projectModules || []).filter(function(m){return engine.key(m.file)!==engine.key(file);}).concat(scan.modules);
    var context=instanceContext(scan.tokens,offset,modules),items=[];
    if(context && options.modules!==false){
        var connectionSymbols=symbols.map(function(s){return s.name;});
        (context.parameters?context.module.parameters:context.module.ports).forEach(function(p){
            if(context.used[p.name]){return;}
            items.push({label:p.name,kind:'field',detail:(p.direction || p.kind)+' '+p.width+' — '+context.module.name,insert:(context.dot?'':'.')+escapeSnippet(p.name)+'(${1:'+(connectionSymbols.indexOf(p.name)>=0?escapeSnippet(p.name):'')+'})',snippet:true});
        });return items;
    }
    if(options.signals!==false){
        symbols.forEach(function(s){
            items.push({label:s.name,kind:isConstant(s)?'constant':'variable',detail:'BUAA-CO-VerilogSyntax · '+s.kind+' '+s.width+(s.value?' = '+s.value:''),insert:s.name});
        });
    }
    var line=text.slice(text.lastIndexOf('\n',offset-1)+1,offset);
    if(options.modules!==false && current && offset>current.headerEnd && /^\s*[a-zA-Z_][\w$]*\s*$|^\s*$/.test(line)){
        var counts={};modules.forEach(function(m){counts[m.name]=(counts[m.name]||0)+1;});
        modules.forEach(function(m){if(m.name===current.name || counts[m.name]!==1){return;}
            items.push({label:m.name,kind:'module',detail:'BUAA-CO-VerilogSyntax · 实例化 '+m.name+'（'+m.ports.length+' 个端口）',insert:snippet(m,current,false),snippet:true});
            if(m.parameters.some(function (param) { return !param.included; })){items.push({label:m.name+' #(...)',filter:m.name,kind:'module',detail:'BUAA-CO-VerilogSyntax · 实例化并覆盖参数',insert:snippet(m,current,true),snippet:true});}
        });
    }
    return items;
}

function meaning(text,offset,file,readInclude,getProjectModules) {
    var scan=parse(text,file,readInclude);
    if (scan.ignored.some(function (token) { return offset>=token.start && offset<token.end; })) { return; }
    var tokens=scan.tokens;
    var index=tokens.findIndex(function (token) { return id(token) && offset>=token.start && offset<=token.end; });
    if (index<0) { return; }
    var token=tokens[index], previous=tokens[index-1], following=tokens[index+1];
    var current=moduleAt(scan,token.start);
    var symbols=visibleSymbols(scan,current,token.start);
    var before=tokens[index-2];
    var isModuleName=current && previous && token.text===current.name &&
        (previous.text==='module' || (before && before.text==='module' && /^(automatic|static)$/.test(previous.text)));
    var qualified=previous && (previous.text==='.' || previous.text===':' && before && before.text===':');
    var symbol=!isModuleName && !qualified && symbols.find(function (item) { return item.name===token.text; });
    var description;
    if (symbol) {
        description=symbol.description || p7.symbol(current,symbol,symbols);
    } else if (isModuleName) {
        description=current.description || p7.module(current);
    } else if (current && (id(following) || following && following.text==='#' || previous && (id(previous) || previous.text===')' || previous.text==='.'))) {
        var modules=scan.modules.concat(getProjectModules ? getProjectModules() : []);
        var instance=instanceMeaning(tokens,index,modules);
        if (instance) {
            description=instance.symbol ? instance.symbol.description || p7.symbol(instance.module,instance.symbol,instance.module.symbols) :
                instance.module.description || p7.module(instance.module);
        }
    }
    if (!description) { return; }
    return { description: description, start: token.start, end: token.end };
}

function instanceMeaning(tokens,index,modules) {
    // Only consider known module types in the form "Type [#(...)] name (...)".
    var matches=[];
    for (var i=index; i>=0 && tokens[i].text!==';'; i--) {
        var name=tokens[i].text;
        var candidates=modules.filter(function (mod) { return mod.name===name; });
        if (candidates.length!==1 || tokens[i-1] && /^(module|automatic|static)$/.test(tokens[i-1].text)) { continue; }
        var next=i+1, parameterStart=-1;
        if (tokens[next] && tokens[next].text==='#' && tokens[next+1] && tokens[next+1].text==='(') {
            parameterStart=next+1;
            var parameterEnd=close(tokens,parameterStart);
            if (parameterEnd<0) { continue; }
            next=parameterEnd+1;
        }
        if (!id(tokens[next]) || !tokens[next+1] || tokens[next+1].text!=='(') { continue; }
        var mod=candidates[0];
        if (index===i || index===next) { return { module: mod }; }
        if (tokens[index-1].text!=='.' || !tokens[index+1] || tokens[index+1].text!=='(') { continue; }
        var open=index<next ? parameterStart : next+1;
        if (open<0 || index<=open) { continue; }
        var end=close(tokens,open);
        if (end>=0 && index>=end) { continue; }
        matches.push({ module: mod, symbol: (index<next ? mod.parameters : mod.ports).find(function (s) { return s.name===tokens[index].text; }) });
    }
    return matches.find(function (match) { return match.symbol; });
}
function register(vscode,context){
    var cache=new Map();
    var moduleCache=new Map();
    function project(document,cancellation) {
        var folder=vscode.workspace.getWorkspaceFolder(document.uri);
        var config=vscode.workspace.getConfiguration('p4Syntax',document.uri);
        var root=folder?folder.uri.fsPath:path.dirname(document.uri.fsPath);
        var open=new Map(), loaded=new Map(), collected;
        vscode.workspace.textDocuments.forEach(function (doc) {
            if (doc.uri.scheme==='file') { open.set(engine.key(doc.uri.fsPath),doc); }
        });
        function sources() {
            if (!collected) {
                try {
                    collected=folder?engine.collectSources(root,config.get('sourceDirectories',['src'])):{files:[],directories:[]};
                } catch (_) {
                    collected={files:[],directories:[]};
                }
            }
            return collected;
        }
        function source(file) {
            var key=engine.key(file);
            if (loaded.has(key)) { return loaded.get(key); }
            var doc=open.get(key), entry=cache.get(key);
            if (doc) {
                if (!entry || entry.document!==doc || entry.version!==doc.version) {
                    entry={file:file,text:doc.getText(),document:doc,version:doc.version};
                    cache.set(key,entry);
                }
            } else {
                try {
                    var stat=fs.statSync(file);
                    if (stat.isFile()) {
                        var stamp=stat.mtimeMs+':'+stat.size;
                        if (!entry || entry.stamp!==stamp) {
                            entry={file:file,stamp:stamp,text:decode(fs.readFileSync(file))};
                            cache.set(key,entry);
                        }
                    } else {
                        entry=undefined;
                    }
                } catch (_) { entry=undefined; }
            }
            loaded.set(key,entry);
            return entry;
        }
        function readInclude(from,name) {
            if (cancellation.isCancellationRequested) { return; }
            if (path.isAbsolute(name)) { return source(name); }
            var configured=config.get('includeDirectories',[]).map(function (dir) { return path.resolve(root,dir); });
            var local=[path.dirname(from),root].concat(configured);
            function resolve(directory) { return source(path.resolve(directory,name)); }
            function find(directories) {
                for (var dir of directories) {
                    var match=resolve(dir);
                    if (match) { return match; }
                }
            }
            return find(local) || find(sources().directories) ||
                find(new Set(sources().files.map(function (file) { return path.dirname(file); })));
        }
        function modules() {
            var result=[];
            var current=engine.key(document.uri.fsPath);
            sources().files.forEach(function (file) {
                var key=engine.key(file);
                if (key===current || cancellation.isCancellationRequested) { return; }
                var entry=source(file);
                if (!entry) { return; }
                var parsed=moduleCache.get(key);
                if (!parsed || parsed.entry!==entry || parsed.dependencies.some(function (dependency) {
                    return readInclude(dependency.from,dependency.name)!==dependency.source;
                })) {
                    var dependencies=[];
                    var scan=parse(entry.text,file,function (from,name) {
                        var included=readInclude(from,name);
                        dependencies.push({ from:from, name:name, source:included });
                        return included;
                    });
                    parsed={ entry:entry, dependencies:dependencies, modules:scan.modules };
                    if (!cancellation.isCancellationRequested) { moduleCache.set(key,parsed); }
                }
                result=result.concat(parsed.modules);
            });
            return result;
        }
        if (cache.size>256) { cache.clear(); moduleCache.clear(); }
        return { config:config, readInclude:readInclude, modules:modules };
    }
    var provider={provideCompletionItems:function(document,position,cancellation){
        var context=project(document,cancellation),c=context.config;
        var options={signals:c.get('completion.signals',true),modules:c.get('completion.modules',true)};
        if(!options.signals && !options.modules){return [];}
        var projectModules=options.modules?context.modules():[];
        if(cancellation.isCancellationRequested){return [];}
        var range=document.getWordRangeAtPosition(position,/[a-zA-Z_][\w$]*/);
        return proposals(document.getText(),document.offsetAt(position),document.uri.fsPath,projectModules,options,context.readInclude).map(function(p){
            var kind=p.kind==='module'?vscode.CompletionItemKind.Snippet:p.kind==='constant'?vscode.CompletionItemKind.Constant:p.kind==='field'?vscode.CompletionItemKind.Field:vscode.CompletionItemKind.Variable;
            var item=new vscode.CompletionItem(p.label,kind);item.detail=p.detail;item.insertText=p.snippet?new vscode.SnippetString(p.insert):p.insert;
            item.range=range || new vscode.Range(position,position);item.filterText=p.filter || p.label;return item;
        });
    }};
    var languages=[{language:'verilog',scheme:'file'},{language:'systemverilog',scheme:'file'}];
    context.subscriptions.push(vscode.languages.registerCompletionItemProvider(languages,provider,'.'));
    context.subscriptions.push(vscode.languages.registerHoverProvider(languages,{
        provideHover:function (document,position,cancellation) {
            var context=project(document,cancellation);
            var result=meaning(document.getText(),document.offsetAt(position),document.uri.fsPath,context.readInclude,context.modules);
            if (!result || cancellation.isCancellationRequested) { return; }
            var content=new vscode.MarkdownString().appendText(result.description);
            return new vscode.Hover(content,new vscode.Range(document.positionAt(result.start),document.positionAt(result.end)));
        }
    }));
}
module.exports={parse:parse,proposals:proposals,meaning:meaning,snippet:snippet,register:register};
