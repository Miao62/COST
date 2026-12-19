// QA only. Runs the compiled COS(T).exe assembly in an isolated profile.
// The system save picker is replaced by a test directory. WebView2 still performs every download.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using CostDesktop;

sealed class Probe : LabWindow {
    static readonly JavaScriptSerializer JSON = new JavaScriptSerializer();
    readonly string root;
    readonly bool repeat;
    readonly bool course;
    readonly Stopwatch clock = Stopwatch.StartNew();
    string phase = "init";
    bool stopped;
    bool cancelOnce;
    readonly System.Windows.Forms.Timer timeout = new System.Windows.Forms.Timer {Interval=95000};
    const string Helpers = @"const q = s=>document.querySelector(s),
      all = s=>[...document.querySelectorAll(s)],
      click = label=>all('button').find(el=>el.textContent.trim()===label || el.getAttribute('aria-label')===label).click(),
      saved = k=>JSON.parse(localStorage.getItem('cost.experiments.v1.'+k)),
      active = ()=>saved(q('#app').dataset.id),
      key = (key,ctrlKey=false)=>document.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true})),
      at = (id,tick)=>q('#app')?.dataset.id===id && !q('#cost-intro,dialog[open],.empty-figure') &&
        q('.trace')?.dataset.tick===String(tick) && q('.graph')?.dataset.tick===String(tick) &&
        saved(id)?.now?.id===id && document.fonts.status==='loaded';";

    Probe(string folder, string mode) : base(Path.Combine(folder, mode=="course" ? "course-profile" : "profile")) {
        root = folder;
        repeat = mode=="resume";
        course = mode=="course";
        if (course) timeout.Interval=300000;
        Text = "COS(T) · QA";
        ShowInTaskbar = false;
        WindowState = FormWindowState.Normal;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(-16000,-16000);
        ClientSize = new Size(1366,768);
        timeout.Tick += (s,e) => ReportError(new TimeoutException("QA timed out"));
        timeout.Start();
    }
    protected override bool ShowWithoutActivation { get { return true; } }

    [STAThread]
    public static int Main(string[] args) {
        if (args.Length!=2) return 2;
        var folder = Path.GetFullPath(args[0]);
        Directory.CreateDirectory(folder);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Environment.ExitCode = 3;
        using (var test = new Probe(folder, args[1])) Application.Run(test);
        return Environment.ExitCode;
    }
    void Log(string detail) {
        File.AppendAllText(Path.Combine(root,"run.log"),(course?"course ":repeat?"resume ":"launch ")+clock.ElapsedMilliseconds+" ms  "+detail+Environment.NewLine,Encoding.UTF8);
    }
    void Check(bool pass, string detail) {
        if (!pass) throw new InvalidOperationException(detail);
        Log("PASS "+detail);
    }
    protected override string SelectExport(string name, string ext) {
        Log("export "+name);
        if (cancelOnce) { cancelOnce=false; return null; }
        if (name.EndsWith("-AB.json")) System.Threading.Thread.Sleep(2600);
        return Path.Combine(root, name);
    }
    protected override void ExportProblem(string err) { ReportError(new IOException(err)); }
    protected override void ReportError(Exception err) {
        if (stopped) return;
        Log("FAIL "+phase+"  "+err);
        End(1);
    }
    void End(int code) {
        if (stopped) return;
        stopped=true;
        timeout.Stop();
        Environment.ExitCode = code;
        BeginInvoke(new Action(Close));
    }
    async Task<string> JS(string code) {
        return await Core.ExecuteScriptAsync("(()=>{"+Helpers+code+"})()");
    }
    async Task Await(string title, string condition, int max=8000) {
        phase = title;
        var start = clock.ElapsedMilliseconds;
        while (clock.ElapsedMilliseconds-start < max) {
            if (await JS("return !!("+condition+")")=="true") { Log("PASS "+title); return; }
            await Task.Delay(70);
        }
        await Snapshot("problem");
        Log(await JS(@"return {href:location.href,body:document.body?.innerText.slice(0,430),id:q('#app')?.dataset,
            modal:q('dialog')?.innerText.slice(0,420),fonts:document.fonts.status,xy:[innerWidth,innerHeight],
            desk:!!q('.desktop-lessons'),steps:[q('.graph')?.dataset.tick,q('.trace')?.dataset.tick]}"));
        throw new TimeoutException(title);
    }
    async Task Snapshot(string name) {
        await Task.Delay(160);
        using (var file=File.Create(Path.Combine(root,name+".png")))
            await Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
    }
    async Task Export(string label, string filename) {
        phase = filename;
        var path = Path.Combine(root,filename);
        await JS("click("+JSON.Serialize(label)+")");
        for(int i=0;i<70;i++){
            await Task.Delay(100);
            if (File.Exists(path) && new FileInfo(path).Length>64) {
                var txt = File.ReadAllText(path);
                if (filename.EndsWith(".json")) {
                    var point = JSON.DeserializeObject(txt);
                    Check(point!=null && txt.Contains("COS(T).") && txt.Contains("OS-A"), "JSON "+filename);
                } else Check(txt.Contains("OS-A") && txt.Contains("SRTF"),"Markdown "+filename);
                return;
            }
        }
        throw new IOException("No exported file "+path);
    }
    async Task SaveAndReadBack() {
        await JS("key('s',true)");
        await Await("Ctrl+S","q('.modal-library[open] .desktop-lessons') && !q('.desktop-lessons').open");
        await JS("click('保存快照')");
        await Await("named A/B snapshot","saved('books')?.[0].pin.params.policy==='FCFS' && saved('books')[0].snapshot.params.policy==='SRTF'");
        cancelOnce=true;
        await JS("click('导出 JSON')");
        for(int i=0;i<40 && cancelOnce;i++) await Task.Delay(80);
        await Task.Delay(250);
        Check(!cancelOnce && !File.Exists(Path.Combine(root,"COST-OS-A.json")),"cancel native download");
        await Export("导出 JSON","COST-OS-A.json");
        await Export("导出对照 JSON","COST-OS-A-AB.json");
        await Export("实验记录","COST-OS-A-AB.md");
        await JS("click('关闭')");
        await Await("dismiss library", "!q('dialog')");
    }
    async Task SelectLesson(int index, string id, int tick, bool manual) {
        string num=index.ToString("00");
        await JS("key('o',true)");
        await Await("Ctrl+O "+num, "q('.desktop-lessons[open]') && all('[data-lesson]').length===12 && document.activeElement?.dataset.lesson==='01'");
        if(index==1) {
            await Snapshot("lessons");
            await JS("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))");
            await Await("keyboard selection","document.activeElement?.dataset.lesson==='03'");
            await JS("key('s',true)");
            await Await("back to snapshot list","!q('.desktop-lessons').open && q('.library-actions').offsetHeight>0");
            await JS("key('o',true)");
            await Await("lessons reopen","q('.desktop-lessons[open]') && document.activeElement?.dataset.lesson==='01' && q('.library-actions').offsetHeight===0");
        }
        await JS("q('[data-lesson=\""+num+"\"]').click()");
        string mode = manual ? "q('#app').dataset.mode==='manual' && !active().pin && active().now.attempts.length===0" :
                    "q('#app').dataset.mode==='quick' && active().pin?.id==='"+id+"'";
        await Await("lesson "+num+" "+id+" at "+tick, "at('"+id+"',"+tick+") && "+mode);
        if(index==1) {
            await Await("cold read comparison","active().pin.params.policy==='FCFS' && active().now.params.policy==='SRTF'");
            await SaveAndReadBack();
        }
        if(index==5) await Snapshot("manual");
    }
    public class Board {
        public string id {get;set;}
        public double tick {get;set;}
        public int frames {get;set;}
    }

    async Task CheckCourse() {
        var boards=JSON.Deserialize<Board[]>(File.ReadAllText(Path.Combine(root,"course.json")));
        Check(boards.Length==118 && boards.Select(b=>b.id).Distinct().Count()==118,"118 unique entries in reference run");
        const string framed=@"q('.graph')?.dataset.tick===q('.trace')?.dataset.tick &&
            !q('.empty-figure,aside>.controls>.verdict.wrong') && q('.graph').clientWidth >=200 && q('.graph').clientHeight >=100 &&
            q('aside').clientWidth>120 && q('h1')?.innerText.trim() && q('aside .prompt .t')?.innerText.trim() &&
            q('aside .prompt h2')?.innerText.trim() && q('.board-wrap')?.innerText.length>0 &&
            Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth<2 &&
            !/(\bundefined\b|NaN\s*(ms|次|ps|ns|拍|MB|KiB|%))/i.test(q('.ledger')?.innerText)";
        foreach (var board in boards) {
            var id = JSON.Serialize(board.id);
            string tick = board.tick.ToString(System.Globalization.CultureInfo.InvariantCulture);
            await JS("key('k',true)");
            await Await("directory "+board.id, "q('.modal-directory[open]') && all('[data-route]').some(item=>item.dataset.route==="+id+")");
            await JS("all('.dir-item').find(item=>item.dataset.route==="+id+").click()");
            await Await("default "+board.id+" "+tick, "at("+id+","+tick+") && "+framed);
            await JS("key('End')");
            await Await("last "+board.id+" "+board.frames,"active()?.now.cursor==="+(board.frames-1)+" && "+framed);
            await JS("key('Home')");
            await Await("first "+board.id,"active()?.now.cursor===0 && "+framed);
        }
        await Await("no external resources during sweep", "!performance.getEntriesByType('resource').some(e=>/^https?:/.test(e.name) && !e.name.startsWith(location.origin+'/'))");
    }

    protected override async Task AfterNavigate() {
        Log("runtime "+Core.Environment.BrowserVersionString);
        Core.PermissionRequested += (s,e) => Log("permission "+e.Uri+" "+e.PermissionKind+" "+e.State);
        Core.DownloadStarting += (s,e) => Log("download "+Path.GetFileName(e.ResultFilePath)+" "+e.Handled);
        await Await("app loaded","q('#app') && !q('#cost-intro') && q('.graph') && q('.trace')",21000);
        double scale = JSON.Deserialize<double>(await JS("return devicePixelRatio"));
        ClientSize = new Size((int)Math.Round(1366*scale),(int)Math.Round(768*scale));
        await Task.Delay(220);
        Log(await JS("return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,origin:location.origin,fonts:[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family),duration:performance.getEntriesByName('cost-intro')[0]?.duration}"));
        if (course) {
            await CheckCourse();
        } else if (repeat) {
            await Await("saved selection after process restart","at('OS-A',5) && active().now.params.policy==='SRTF' && active().pin?.params.policy==='FCFS' && saved('books')[0].snapshot.id==='OS-A' && saved('seen')===true");
            await Snapshot("restore");
            await JS("key('s',true)");
            await Await("named snapshot visible","q('.library-item')?.innerText.includes('A / B')");
            await Snapshot("snapshots");
        } else {
            await Await("joint cold FCFS","at('OS-A',5) && active().now.params.policy==='FCFS' && active().now.params.cache==='cold'");
            await Snapshot("joint");
            await Await("classroom shortcut visible","q('.tools .desktop-launch')?.offsetWidth>0 && q('.tools').getBoundingClientRect().left>q('nav').getBoundingClientRect().right");
            await JS("q('.desktop-launch').click()");
            await Await("direct classroom entry","q('.desktop-lessons[open]') && all('[data-lesson]').length===12");
            await JS("click('关闭')");
            await Await("classroom cancels without changing work","!q('dialog') && at('OS-A',5) && !active().pin");
            await JS("key('t')");
            await Await("folded trace retains transport","q('.trace.folded .trcontrols').offsetHeight>0 && q('.trace .tracks').offsetHeight===0 && at('OS-A',5)");
            await JS("key('Escape')");
            await Await("restore trace with Escape","q('.trace .tracks').offsetHeight>0 && at('OS-A',5)");
            await JS("q('[data-tab=co]').click()");
            await Await("CO H1 cycle 4","at('CO-6F',4)");
            await Snapshot("co");
            await JS("key('ArrowRight')");
            await Await("CO step 5","at('CO-6F',5)");
            await JS("q('[data-tab=os]').click()");
            await Await("OS call 5","at('OS-02.1',5)");
            await Snapshot("os");
            await JS("q('[data-tab=co]').click()");
            await Await("CO retains cycle","at('CO-6F',5)");
            await JS("key('k',true)");
            await Await("Ctrl+K","q('.modal-directory[open] input[type=search]') && all('[data-route]').length>20");
            await JS("click('关闭')");
            await Await("course closed","!q('dialog')");
            await JS("click('快捷键')");
            await Await("desktop shortcuts in help","q('.modal-keys') && all('.desktop-key').length===2");
            await JS("click('关闭')");
            await Await("keys closed","!q('dialog')");
            var ids = new[]{"OS-A","CO-6F","OS-02.1","CO-6F","OS-05.1","OS-09.2","OS-11.2","CO-3H","CO-3G","CO-7D","CO-5L","OS-12.4"};
            var ticks = new[]{5,4,4,5,0,2,2,1,1,5,7,2};
            for(int idx=0; idx<ids.Length;idx++) await SelectLesson(idx+1,ids[idx],ticks[idx],idx>=4 && idx<=7);

            await JS("key('s',true)");
            await Await("import UI ready","q('.modal-library input[type=file]')");
            var json = File.ReadAllText(Path.Combine(root,"COST-OS-A-AB.json"));
            await JS("const input=q('.modal-library input[type=file]'),dt=new DataTransfer(); dt.items.add(new File(["+
                JSON.Serialize(json)+"],'pair.json',{type:'application/json'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))");
            await Await("restore exported pair","at('OS-A',5) && active().now.params.policy==='SRTF' && active().pin?.params.policy==='FCFS'");
            await JS("click('查看对照')");
            await Await("comparison opens","q('.modal-compare[open]')");
            await Snapshot("compare");
            await JS("click('关闭')");
            await Await("closed comparison","!q('dialog')");
            await JS("key('s',true)");
            await Await("invalid import UI","q('.modal-library input[type=file]')");
            await JS(@"const f=q('.modal-library input[type=file]'),t=new DataTransfer();t.items.add(new File(['{}'],'bad.json',{type:'application/json'}));f.files=t.files;f.dispatchEvent(new Event('change',{bubbles:true}))");
            await Await("invalid JSON schema rejected","q('.modal-library [role=alert]') && active().now.params.policy==='SRTF'");
            await JS("click('关闭')");
            await Await("offline resources only","!performance.getEntriesByType('resource').some(e=>/^https?:/.test(e.name) && !e.name.startsWith(location.origin+'/')) && !q('dialog')");
            await Task.Delay(600);
        }
        Log("DONE");
        End(0);
    }
}
