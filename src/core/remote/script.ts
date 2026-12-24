// The part of Remote Control that talks to Windows: a small program in PowerShell and C# that waits
// for one order per line and answers with one line. It decides nothing. Which orders it gets is up to
// remote.ts, after the guard. What it checks by itself is only that a click or a key really lands in
// the window it is meant for.
//
// It is C# 5, because that is what every Windows can compile by itself.
const CODE = String.raw`
using System; using System.Collections.Generic; using System.Diagnostics; using System.Linq; using System.Runtime.InteropServices; using System.Text;
using System.Drawing; using System.Drawing.Imaging; using System.Threading; using System.Web.Script.Serialization; using System.Windows; using System.Windows.Automation;

public static class CinderpandaHands {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct BOTH { [FieldOffset(0)] public MOUSE mouse; [FieldOffset(0)] public KEY key; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public BOTH u; }
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, Each f, IntPtr p);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32")] static extern IntPtr GetLastActivePopup(IntPtr h);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool PhysicalToLogicalPointForPerMonitorDPI(IntPtr h, ref POINT p);
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32")] static extern uint GetCurrentThreadId();
  [DllImport("user32")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint how, uint ms, out IntPtr result);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint how, uint ms, out IntPtr result);
  [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint f);
  [DllImport("user32")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint how);
  [DllImport("user32")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32")] static extern int GetSystemMetrics(int n);
  [DllImport("user32")] static extern int GetWindowLong(IntPtr h, int n);
  [DllImport("user32", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  [DllImport("kernel32")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint f, StringBuilder s, ref uint n);
  [DllImport("advapi32")] static extern bool OpenProcessToken(IntPtr h, uint a, out IntPtr t);
  [DllImport("advapi32")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int n, out int r);

  class Wrong : Exception { public Wrong(string m) : base(m) { } }
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
  static readonly Dictionary<int, AutomationElement> Known = new Dictionary<int, AutomationElement>();
  static int next;

  public static string Do(string line) {
    SetThreadDpiAwarenessContext(new IntPtr(-4)); // real pixels, on every screen
    var answer = new Dictionary<string, object>();
    try {
      var o = Json.Deserialize<Dictionary<string, object>>(line);
      answer["result"] = Run((string)o["op"], o);
    } catch (Wrong e) { answer["error"] = e.Message; }
    catch (ElementNotAvailableException) { answer["error"] = "That part of the window is gone."; }
    catch (Exception e) { answer["error"] = "Windows could not do that: " + e.Message; }
    return Json.Serialize(answer);
  }

  static object Run(string op, Dictionary<string, object> o) {
    if (op == "windows") return Windows();
    if (op == "front-id") return Handle(GetAncestor(GetForegroundWindow(), 3));
    if (op == "media") { Press(Codes(o)); return true; }
    var h = new IntPtr(Convert.ToInt64(o["id"]));
    if (!IsWindow(h)) throw new Wrong("That window is closed.");
    switch (op) {
      case "watch": return Watch(h, o);
      case "picture": return Picture(h, (string)o["file"]);
      case "look": return Look(h, Convert.ToInt32(o["max"]));
      case "find": return Find(h, (string)o["on"], o.ContainsKey("field") && true.Equals(o["field"]), o.ContainsKey("near"), o.ContainsKey("strict"));
      case "focus": { CheckFront(h); var f = AutomationElement.FocusedElement; return f == null ? new { } : Read(f); }
      case "scale": { RECT w; GetWindowRect(h, out w); var a = new POINT { X = w.L, Y = w.T }; var b = new POINT { X = w.R, Y = w.B }; return new { scale = PhysicalToLogicalPointForPerMonitorDPI(h, ref a) && PhysicalToLogicalPointForPerMonitorDPI(h, ref b) && b.X > a.X ? (double)(w.R - w.L) / (b.X - a.X) : 1 }; }
      case "read": return Read(Ref(o));
      case "put": CheckFront(h); Put(Ref(o), (string)o["text"]); return true;
      case "front": Front(h); return true;
      case "aim": { Front(h); return Spot(Aim(h, o).p); }
      case "click": { var a = Aim(h, o); var kind = (string)o["kind"]; if (a.sure == 2 || a.exact && kind != "left" || a.sure == 1 && (kind != "left" || !CanDo(a.e))) Click(h, a.p, kind); else if (kind == "left") { CheckFront(h); Do(a.e); } else throw new Wrong("Something else covers that spot: " + a.other + "."); return true; }
      case "scroll": Scroll(h, Point(h, o), Convert.ToInt32(o["amount"])); return true;
      case "type": return Type(h, (string)o["text"], !o.ContainsKey("field"));
      case "press": CheckFront(h); Press(Codes(o)); return true;
      case "minimize": ShowWindow(h, 6); return true;
      case "maximize": ShowWindow(h, 3); Front(h); return true;
      case "restore": ShowWindow(h, 9); Front(h); return true;
      case "close": PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); return true;
    }
    throw new Wrong("Unknown order.");
  }

  static int[] Codes(Dictionary<string, object> o) { return ((System.Collections.ArrayList)o["keys"]).Cast<object>().Select(k => Convert.ToInt32(k)).ToArray(); }

  // ---- windows ----
  static string Handle(IntPtr h) { return h.ToInt64().ToString(); }
  static string Text(IntPtr h) { var s = new StringBuilder(400); GetWindowText(h, s, 400); return s.ToString(); }
  static string Class(IntPtr h) { var s = new StringBuilder(200); GetClassName(h, s, 200); return s.ToString(); }
  static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  // Apps from the Store live in a frame that belongs to another program.
  static uint RealPid(IntPtr h) {
    uint own = Pid(h), found = own;
    if (Class(h) == "ApplicationFrameWindow") EnumChildWindows(h, (c, p) => { var x = Pid(c); if (x != own) { found = x; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  static string PathOf(uint pid, out bool admin) {
    admin = false;
    var p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) { admin = true; return ""; }
    try {
      IntPtr t; int v, n;
      if (!OpenProcessToken(p, 8, out t)) admin = true;
      else { if (GetTokenInformation(t, 20, out v, 4, out n)) admin = v != 0; CloseHandle(t); }
      var s = new StringBuilder(1024); uint len = 1024;
      return QueryFullProcessImageName(p, 0, s, ref len) ? s.ToString() : "";
    } finally { CloseHandle(p); }
  }
  static object Describe(IntPtr h) {
    bool admin; var path = PathOf(RealPid(h), out admin);
    return new { id = Handle(h), title = Text(h), program = System.IO.Path.GetFileNameWithoutExtension(path), path = path, cls = Class(h), small = IsIconic(h), front = GetAncestor(GetForegroundWindow(), 3) == h, admin = admin, top = (GetWindowLong(h, -20) & 8) != 0 };
  }
  static bool Shown(IntPtr h) { int c; if (!IsWindowVisible(h)) return false; return DwmGetWindowAttribute(h, 14, out c, 4) != 0 || c == 0; }
  static object Windows() {
    var all = new List<object>();
    EnumWindows((h, p) => {
      if (!Shown(h) || GetAncestor(h, 3) != h && Text(h) == "") return true;
      var c = Class(h); RECT r; GetWindowRect(h, out r);
      if (c == "Progman" || c == "WorkerW" || c == "Shell_SecondaryTrayWnd" || (Text(h) == "" && c != "Shell_TrayWnd") || r.R - r.L < 20 || r.B - r.T < 20) return true;
      all.Add(Describe(h));
      return true;
    }, IntPtr.Zero);
    return all;
  }
  static void Front(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    var to = IsWindowEnabled(h) ? h : GetLastActivePopup(h); // a dialog in front of it
    for (var i = 0; i < 12 && !Same(h, GetForegroundWindow()); i++) {
      Send(new[] { Key(0xE8, 0, 0), Key(0xE8, 0, 2) }); // a key without a meaning: Windows lets only the program with the last input change what is in front
      SetForegroundWindow(to);
      if (i > 2) {
        uint me = GetCurrentThreadId(), other, x; other = GetWindowThreadProcessId(GetForegroundWindow(), out x);
        if (AttachThreadInput(me, other, true)) { BringWindowToTop(to); SetForegroundWindow(to); AttachThreadInput(me, other, false); }
      }
      Thread.Sleep(60);
    }
    CheckFront(h);
  }
  // The window itself, a dialog that belongs to it, or one of its menus.
  static bool Same(IntPtr h, IntPtr other) {
    if (other == IntPtr.Zero) return false;
    // The window itself, or a dialog that belongs to it. Not the other way round: behind a dialog is not the dialog.
    var up = GetAncestor(other, 2);
    for (var i = 0; i < 20 && up != IntPtr.Zero; i++) { if (up == h) return true; up = GetWindow(up, 4); }
    var pid = Pid(GetAncestor(other, 2));
    if (pid != Pid(h) && pid != RealPid(h)) return false;
    var c = Class(GetAncestor(other, 2));
    return c == "#32768" || c.Contains("Popup") || c.Contains("DropDown") || c.Contains("DropShadow") || c.Contains("ComboLBox");
  }
  static void CheckFront(IntPtr h) {
    var f = GetForegroundWindow();
    if (!Same(h, f)) throw new Wrong("Another window came to the front: " + (f == IntPtr.Zero ? "none" : Text(GetAncestor(f, 3))) + ". The user may be using it, so leave that window alone. Try the rest of the steps once more.");
  }

  // ---- what is in a window ----
  static readonly Dictionary<int, string> Kinds = new Dictionary<int, string> {
    { ControlType.Button.Id, "button" }, { ControlType.Edit.Id, "text field" }, { ControlType.Document.Id, "text area" }, { ControlType.CheckBox.Id, "check box" }, { ControlType.ComboBox.Id, "list box" },
    { ControlType.ListItem.Id, "list item" }, { ControlType.MenuItem.Id, "menu item" }, { ControlType.RadioButton.Id, "option" }, { ControlType.TabItem.Id, "tab" }, { ControlType.Hyperlink.Id, "link" },
    { ControlType.TreeItem.Id, "tree item" }, { ControlType.DataItem.Id, "row" }, { ControlType.SplitButton.Id, "button" }, { ControlType.Slider.Id, "slider" }, { ControlType.Spinner.Id, "number field" }, { ControlType.Text.Id, "text" } };
  class Node { public AutomationElement e; public string kind, name, part; public Node menu, box; public bool hidden; public List<Node> inside = new List<Node>(); }
  static readonly CacheRequest Wanted = MakeWanted();
  static CacheRequest MakeWanted() {
    var c = new CacheRequest { TreeScope = TreeScope.Subtree, AutomationElementMode = AutomationElementMode.Full };
    foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsOffscreenProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsPasswordProperty,
      AutomationElement.AutomationIdProperty, ValuePattern.ValueProperty, ExpandCollapsePattern.ExpandCollapseStateProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty, RangeValuePattern.ValueProperty, RangeValuePattern.MinimumProperty, RangeValuePattern.MaximumProperty }) c.Add(p);
    return c;
  }
  static List<IntPtr> Parts(IntPtr h) {
    var list = new List<IntPtr>();
    EnumWindows((w, p) => { if (w != h && Shown(w) && Same(h, w)) list.Add(w); return true; }, IntPtr.Zero); // menus and dialogs first, they are on top
    if (IsWindowEnabled(h) || list.Count == 0) list.Add(h); // behind a dialog that has to be answered, nothing can be used
    return list;
  }
  // Programs built on a browser describe their page only after someone asked for it once.
  static List<Node> All(IntPtr h) {
    var list = Once(h);
    for (var i = 0; i < 5 && Class(h).StartsWith("Chrome_WidgetWin") && !list.Any(n => n.kind == "text area"); i++) { Thread.Sleep(300); list = Once(h); }
    return list;
  }
  static List<Node> Once(IntPtr h) {
    var list = new List<Node>();
    foreach (var w in Parts(h)) {
      try { Walk(AutomationElement.FromHandle(w).GetUpdatedCache(Wanted), list, w == h ? null : Clean(Text(w)), null, null, 0); } catch (ElementNotAvailableException) { } catch (ArgumentException) { }
    }
    return list;
  }
  static void Walk(AutomationElement up, List<Node> list, string part, Node menu, Node box, int depth) {
    if (depth > 90 || list.Count > 6000) return;
    foreach (AutomationElement e in up.CachedChildren) {
      var type = e.Cached.ControlType;
      if (type == ControlType.TitleBar || type == ControlType.ScrollBar || type == ControlType.Thumb) continue; // closing and scrolling have steps of their own
      string kind; Node here = null;
      if (Kinds.TryGetValue(type.Id, out kind) && !(box != null && kind != "list item")) {
        var b = e.Cached.BoundingRectangle;
        here = new Node { e = e, kind = kind, name = Clean(e.Cached.Name).Replace("&", ""), part = part, menu = menu, box = box, hidden = e.Cached.IsOffscreen || b.IsEmpty || b.Width < 1 || b.Height < 1 };
        if (box != null) box.inside.Add(here); else if (menu != null) menu.inside.Add(here);
        list.Add(here);
        if (kind == "number field" || kind == "slider") continue; // its arrows
      }
      Walk(e, list, part, kind == "menu item" ? here : menu, kind == "list box" ? here : box, depth + 1);
    }
  }
  static string Clean(string s) { return s == null ? "" : string.Join(" ", s.Split(new[] { ' ', '\t', '\r', '\n', '\u00a0' }, StringSplitOptions.RemoveEmptyEntries)); }
  static object Get(AutomationElement e, AutomationProperty p) { var v = e.GetCachedPropertyValue(p, true); return v == AutomationElement.NotSupported ? null : v; }
  static bool Field(string kind) { return kind == "text field" || kind == "text area" || kind == "list box" || kind == "number field" || kind == "slider"; }
  static string Value(Node n) {
    if (n.kind == "number field") { // what is typed there, the number itself often lags behind
      var edit = IntPtr.Zero; EnumChildWindows(new IntPtr(n.e.Current.NativeWindowHandle), (w, p) => { if (Class(w).ToUpperInvariant().Contains("EDIT")) { edit = w; return false; } return true; }, IntPtr.Zero);
      if (n.e.Current.NativeWindowHandle != 0 && edit != IntPtr.Zero) { var typed = new StringBuilder(200); IntPtr took; SendMessageTimeout(edit, 0x0D, new IntPtr(200), typed, 2, 300, out took); if (typed.Length > 0) return typed.ToString(); }
      foreach (AutomationElement c in n.e.CachedChildren) if (c.Cached.ControlType == ControlType.Edit) { var typed = Get(c, ValuePattern.ValueProperty) as string; if (!string.IsNullOrEmpty(typed)) return typed; }
    }
    if (n.kind == "number field" || n.kind == "slider") { var r = Get(n.e, RangeValuePattern.ValueProperty); if (r != null) return Convert.ToString(r, System.Globalization.CultureInfo.InvariantCulture); }
    if (n.kind == "list box") { var chosen = n.inside.FirstOrDefault(i => true.Equals(Get(i.e, SelectionItemPattern.IsSelectedProperty))); if (chosen != null) return chosen.name; }
    var v = Get(n.e, ValuePattern.ValueProperty) as string;
    object t;
    if (string.IsNullOrEmpty(v) && (n.kind == "text field" || n.kind == "text area") && n.e.TryGetCurrentPattern(TextPattern.Pattern, out t)) v = ((TextPattern)t).DocumentRange.GetText(6000);
    if (v == n.name && n.kind == "text field") return null; // some say their own name when they are empty
    if (v != null && v.Trim('\uFEFF', ' ', '\n', '\r') == "") v = ""; // empty message fields keep an invisible sign
    if (v != null) v = v.Replace("\r\n", "\n").Replace('\r', '\n'); // Notepad has line ends of its own
    return v == null ? null : v.Length > 6000 ? v.Substring(0, 6000) : v;
  }
  static string Leaves(Node n, string before) { return string.Join(", ", n.inside.Select(i => i.inside.Count > 0 ? Leaves(i, before + i.name + " > ") : before + i.name)); }
  static Dictionary<string, object> Item(Node n, bool full) {
    var d = new Dictionary<string, object> { { "name", n.name }, { "type", n.kind } };
    if (n.part != null) d["part"] = n.part;
    if (!n.e.Cached.IsEnabled) d["off"] = true;
    if (n.e.Cached.IsPassword) { d["password"] = true; return d; } // what is in it never leaves this program
    var on = Get(n.e, TogglePattern.ToggleStateProperty);
    if (on is ToggleState) d["on"] = (ToggleState)on == ToggleState.On;
    if (true.Equals(Get(n.e, SelectionItemPattern.IsSelectedProperty))) d["chosen"] = true;
    var wide = Get(n.e, ExpandCollapsePattern.ExpandCollapseStateProperty); if (n.kind == "list box" && wide is ExpandCollapseState && (ExpandCollapseState)wide == ExpandCollapseState.Expanded) d["open"] = true;
    if (!full) return d;
    if (Field(n.kind)) { var v = Value(n); if (!string.IsNullOrEmpty(v)) d["value"] = v; }
    if (n.kind == "list box" && n.inside.Count > 0) d["choices"] = n.inside.Take(40).Select(i => i.name).ToArray();
    if (n.kind == "number field" || n.kind == "slider") { var low = Get(n.e, RangeValuePattern.MinimumProperty); var high = Get(n.e, RangeValuePattern.MaximumProperty); if (low is double && high is double && (double)high > (double)low) d["range"] = low + " to " + high; }
    if (n.kind == "menu item" && n.inside.Count > 0) d["inside"] = Leaves(n, "");
    return d;
  }
  static object Look(IntPtr h, int max) {
    if (IsIconic(h)) throw new Wrong("That window is minimized.");
    var items = new List<object>(); var said = new HashSet<string>(); var more = 0; var away = new List<object>();
    foreach (var n in All(h)) {
      if (n.hidden) { if (n.name != "" && n.kind != "text" && n.box == null && n.menu == null && away.Count < 200) { try { away.Add(Item(n, away.Count < 60 && n.kind != "list item")); } catch (ElementNotAvailableException) { } } continue; }
      if (n.name == "" && !Field(n.kind) && !n.e.Cached.IsPassword) continue;
      if (n.kind == "text" ? !said.Add(n.name) : false) continue; // the label of a button once more
      said.Add(n.name);
      if (items.Count >= max) { more++; continue; }
      try { var d = Item(n, true); if (Corner(h, n)) d["closes"] = true; items.Add(d); } catch (ElementNotAvailableException) { }
    }
    return new { items = items, more = more, away = away, blocked = !IsWindowEnabled(h) };
  }
  // Programs that draw their own title bar: the button in the corner closes the whole window.
  static bool Corner(IntPtr h, Node n) {
    if (n.kind != "button" || n.hidden) return false;
    RECT w; var top = n.part == null ? h : IntPtr.Zero; if (top == IntPtr.Zero) return false; GetWindowRect(h, out w); var b = n.e.Cached.BoundingRectangle;
    return b.Right >= w.R - 20 && b.Right <= w.R + 4 && b.Y <= w.T + 20 && b.Width < 110 && b.Height < 80;
  }
  static Dictionary<string, object> Known_(Node n) { var d = Item(n, false); Known[++next] = n.e; d["ref"] = next; if (n.kind == "menu item" && n.inside.Count > 0) d["menu"] = true; return d; }
  static object Find(IntPtr h, string on, bool field, bool near, bool strict) {
    var want = Clean(on).Replace("&", "").ToLowerInvariant();
    if (want.Contains(">")) want = want.Substring(want.LastIndexOf('>') + 1).Trim(); // Export > Table
    var best = new List<Node>(); var level = 0;
    foreach (var n in All(h)) {
      var low = n.name.ToLowerInvariant();
      var unnamed = low == "" && Field(n.kind) && want == n.kind;
      var score = low == want || unnamed ? 6 : n.e.Cached.AutomationId.ToLowerInvariant() == want ? 5 : low.TrimEnd('.', ':', '\u2026', ' ', '*') == want.TrimEnd('.', ':', '\u2026', ' ', '*') && low != "" ? 5 : low.StartsWith(want) ? 4 : low.Contains(want) ? 2 : near && n.kind != "text" && low.Length > 3 && (" " + want + " ").Contains(" " + low.TrimEnd('.', ':', '\u2026', ' ') + " ") && (!strict || low.Contains(" ")) ? 1 : 0;
      if (score == 0) continue;
      score = score * 8 + (n.kind == "text" ? 0 : 4) + (n.hidden ? 0 : 2) + (field && (Field(n.kind) || n.kind == "check box" || n.kind == "option") ? 1 : 0);
      if (score > level) { level = score; best.Clear(); }
      if (score == level) best.Add(n);
    }
    if (best.Count > 1 && best.Any(n => !Corner(h, n))) best = best.Where(n => !Corner(h, n)).ToList(); // "Close" on a page means the page
    // A number box and the text field in it are one thing to a person.
    best = best.Where((n, i) => !Field(n.kind) || !best.Take(i).Any(b => Field(b.kind) && b.name == n.name && !b.hidden && b.e.Cached.BoundingRectangle.IntersectsWith(n.e.Cached.BoundingRectangle))).ToList();
    return new { found = best.Take(20).Select(n => {
      var d = Known_(n);
      if (n.hidden && n.menu != null) { var path = new List<object>(); for (var m = n.menu; m != null; m = m.menu) path.Insert(0, Known_(m)); d["path"] = path; }
      if (n.hidden && n.box != null) d["box"] = Known_(n.box);
      if (Corner(h, n)) d["closes"] = true;
      if (best.Count > 1 && !n.hidden) { RECT w; GetWindowRect(h, out w); var b = n.e.Cached.BoundingRectangle; double x = (b.X + b.Width / 2 - w.L) / Math.Max(1, w.R - w.L), y = (b.Y + b.Height / 2 - w.T) / Math.Max(1, w.B - w.T); d["at"] = (y < 0.33 ? "top" : y > 0.67 ? "bottom" : "middle") + " " + (x < 0.33 ? "left" : x > 0.67 ? "right" : "center"); }
      if (n.kind == "list box") d["choices"] = n.inside.Select(i => i.name).ToArray();
      return d;
    }).ToArray(), blocked = !IsWindowEnabled(h) };
  }
  static AutomationElement Ref(Dictionary<string, object> o) { AutomationElement e; if (!Known.TryGetValue(Convert.ToInt32(o["ref"]), out e)) throw new Wrong("That part of the window is not known."); return e; }
  static object Read(AutomationElement e) {
    if (e.Current.IsPassword) return new { };
    var list = new List<Node>(); var c = e.GetUpdatedCache(Wanted); string kind;
    if (!Kinds.TryGetValue(c.Cached.ControlType.Id, out kind)) return new { };
    var n = new Node { e = c, kind = kind, name = Clean(c.Cached.Name) };
    Walk(c, list, null, null, kind == "list box" ? n : null, 0);
    return Item(n, true);
  }
  // Without the mouse: for sliders, and for fields that did not take what was typed.
  static void Put(AutomationElement e, string text) {
    if (e.Current.IsPassword) throw new Wrong("PASSWORD");
    object p; double number;
    if (e.TryGetCurrentPattern(RangeValuePattern.Pattern, out p) && double.TryParse(text.Replace(',', '.').TrimEnd('%', ' '), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out number)) {
      var r = (RangeValuePattern)p; if (number < r.Current.Minimum || number > r.Current.Maximum) throw new Wrong("It takes only " + r.Current.Minimum + " to " + r.Current.Maximum + "."); r.SetValue(number);
      // Many programs notice a slider only when it is moved by hand: one step to the side and back.
      if (e.Current.ControlType == ControlType.Slider) { try { e.SetFocus(); Thread.Sleep(60); var last = number >= r.Current.Maximum; Press(new[] { last ? 0x25 : 0x27 }); Thread.Sleep(60); Press(new[] { last ? 0x27 : 0x25 }); Thread.Sleep(60); } catch (InvalidOperationException) { } }
    } else if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p) && !((ValuePattern)p).Current.IsReadOnly) ((ValuePattern)p).SetValue(text);
    else throw new Wrong("It can't be set that way.");
  }

  // ---- mouse and keyboard ----
  static object Spot(POINT p) { return new { x = p.X, y = p.Y }; }
  static POINT Point(IntPtr h, Dictionary<string, object> o) {
    AutomationElement e = null; RECT r;
    if (o.ContainsKey("ref") && o["ref"] != null) e = Ref(o);
    if (e == null) { GetWindowRect(h, out r); return new POINT { X = (r.L + r.R) / 2, Y = (r.T + r.B) / 2 }; }
    object s; var b = e.Current.BoundingRectangle;
    if (e.Current.IsOffscreen || b.IsEmpty) {
      try { if (e.TryGetCurrentPattern(ScrollItemPattern.Pattern, out s)) ((ScrollItemPattern)s).ScrollIntoView(); else e.SetFocus(); } catch (InvalidOperationException) { } // most programs show what has the focus
      Thread.Sleep(150); b = e.Current.BoundingRectangle;
    }
    if (b.IsEmpty || double.IsInfinity(b.X) || b.Width < 1) throw new Wrong("That part of the window can't be seen right now.");
    if (!e.Current.IsEnabled) throw new Wrong("That part of the window is switched off.");
    System.Windows.Point p; object range;
    // On a slider, where its handle is.
    if (e.Current.ControlType == ControlType.Slider && e.TryGetCurrentPattern(RangeValuePattern.Pattern, out range)) {
      var v = ((RangeValuePattern)range).Current; var part = v.Maximum > v.Minimum ? (v.Value - v.Minimum) / (v.Maximum - v.Minimum) : 0.5; const int edge = 14;
      if (b.Width >= b.Height && b.Width > 4 * edge) return new POINT { X = (int)(b.X + edge + (b.Width - 2 * edge) * part), Y = (int)(b.Y + Math.Min(b.Height / 2, 16)) };
      if (b.Height > 4 * edge) return new POINT { X = (int)(b.X + Math.Min(b.Width / 2, 16)), Y = (int)(b.Bottom - edge - (b.Height - 2 * edge) * part) };
    }
    // The middle of a check box or a list item may be empty, so the program is asked for the right spot first.
    if (e.TryGetClickablePoint(out p) && b.Contains(p)) return new POINT { X = (int)p.X, Y = (int)p.Y };
    return new POINT { X = (int)(b.X + b.Width / 2), Y = (int)(b.Y + b.Height / 2) };
  }
  // What is really under a spot: 2 the wanted part, 1 nothing with a name of its own, 0 something else.
  // On a screen that is not at 100%, older programs give wrong places for their tabs and menus, and a
  // click there would press a button nobody planned.
  static int Under(IntPtr h, AutomationElement e, POINT p, out string other) {
    var w = WindowFromPoint(p); other = null;
    if (!Same(h, w)) { other = Text(GetAncestor(w, 3)); return 0; }
    try {
      var id = e.GetRuntimeId(); var first = AutomationElement.FromPoint(new System.Windows.Point(p.X, p.Y)); var up = first;
      for (var i = 0; i < 12 && up != null; i++) { if (id.SequenceEqual(up.GetRuntimeId())) return 2; up = TreeWalker.RawViewWalker.GetParent(up); }
      string kind; if (!Kinds.TryGetValue(first.Current.ControlType.Id, out kind) || kind == "text") return 1;
      up = e; id = first.GetRuntimeId();
      for (var i = 0; i < 12 && up != null; i++) { if (id.SequenceEqual(up.GetRuntimeId())) return 1; up = TreeWalker.RawViewWalker.GetParent(up); }
      other = first.Current.Name; return 0;
    } catch (ElementNotAvailableException) { return 1; } catch (COMException) { return 1; } catch (InvalidOperationException) { return 1; }
  }
  // Windows draws older programs bigger on a screen that is not at 100%. They don't know that, and say wrong
  // places for parts without a window of their own. The classic lists and tabs of Windows start at the right
  // place but count in the small size, menus and all the others are wholly in the small size.
  static bool Real(IntPtr h, AutomationElement e, out IntPtr own, out POINT p) {
    p = new POINT(); own = IntPtr.Zero; RECT w; GetWindowRect(h, out w);
    var a = new POINT { X = w.L, Y = w.T }; var b = new POINT { X = w.R, Y = w.B };
    if (!PhysicalToLogicalPointForPerMonitorDPI(h, ref a) || !PhysicalToLogicalPointForPerMonitorDPI(h, ref b) || b.X <= a.X) return false;
    var scale = (double)(w.R - w.L) / (b.X - a.X);
    if (Math.Abs(scale - 1) < 0.02 || e.Current.NativeWindowHandle != 0) return false;
    var up = TreeWalker.RawViewWalker.GetParent(e);
    for (var i = 0; i < 20 && up != null && up.Current.NativeWindowHandle == 0; i++) up = TreeWalker.RawViewWalker.GetParent(up);
    if (up == null) return false;
    own = new IntPtr(up.Current.NativeWindowHandle); RECT c; GetWindowRect(own, out c);
    var box = e.Current.BoundingRectangle; if (box.IsEmpty) return false;
    double x = box.X + box.Width / 2, y = box.Y + box.Height / 2;
    if (System.Text.RegularExpressions.Regex.IsMatch(Class(own), "SysTabControl32|LISTBOX|ComboLBox|SysListView32|SysTreeView32|SysHeader32|ToolbarWindow32", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) { x = c.L + (x - c.L) * scale; y = c.T + (y - c.T) * scale; x = Math.Min(Math.Max(x, c.L + 1), c.R - 2); y = Math.Min(Math.Max(y, c.T + 1), c.B - 2); } // never outside of the list
    else { x = w.L + (x - a.X) * scale; y = w.T + (y - a.Y) * scale; }
    p = new POINT { X = (int)x, Y = (int)y };
    return true;
  }
  // A picture of this one window, for windows that don't tell what is in them. The window draws it itself, so nothing
  // that lies on top of it gets in. If it can't, the screen is taken, but only if nothing else covers the window.
  static object Picture(IntPtr h, string file) {
    if (IsIconic(h)) throw new Wrong("That window is minimized.");
    RECT r; GetWindowRect(h, out r); int w = r.R - r.L, t = r.B - r.T;
    if (w < 20 || t < 20 || w > 10000 || t > 10000) return new { ok = false, w = w, h = t };
    using (var b = new Bitmap(w, t, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); try { PrintWindow(h, dc, 2); } finally { g.ReleaseHdc(dc); } }
      var ok = !Plain(b);
      if (!ok && Free(h, r)) { using (var g = Graphics.FromImage(b)) g.CopyFromScreen(r.L, r.T, 0, 0, new System.Drawing.Size(w, t)); ok = !Plain(b); }
      if (ok) b.Save(file, ImageFormat.Png);
      return new { ok = ok, w = w, h = t };
    }
  }
  // Below the title bar everything has the same color: the program did not draw itself.
  static bool Plain(Bitmap b) {
    var first = b.GetPixel(b.Width / 2, b.Height / 2).ToArgb(); var other = 0;
    for (var y = 1; y < 40; y++) for (var x = 1; x < 60; x++) if (b.GetPixel(b.Width * x / 60, b.Height / 10 + (b.Height - b.Height / 10) * y / 41).ToArgb() != first) other++;
    return other < 12;
  }
  static bool Free(IntPtr h, RECT r) {
    for (var y = 1; y < 16; y++) for (var x = 1; x < 16; x++) if (!Same(h, WindowFromPoint(new POINT { X = r.L + (r.R - r.L) * x / 16, Y = r.T + (r.B - r.T) * y / 16 }))) return false;
    return true;
  }
  static int Num(Dictionary<string, object> o, string key) { return Convert.ToInt32(o[key]); }
  // Notes where the user clicks, also between two orders, and stops soon after the last one.
  static readonly Queue<POINT> Clicks = new Queue<POINT>();
  static Thread listener; static int heard;
  static void Listen(int button) {
    heard = Environment.TickCount;
    if (listener != null && listener.IsAlive) return;
    lock (Clicks) Clicks.Clear();
    GetAsyncKeyState(button);
    listener = new Thread(() => {
      SetThreadDpiAwarenessContext(new IntPtr(-4));
      var held = (GetAsyncKeyState(button) & 0x8000) != 0;
      while (Environment.TickCount - heard < 5000) {
        var state = GetAsyncKeyState(button); var down = (state & 0x8000) != 0;
        if (down && !held || !held && (state & 1) != 0) { POINT p; GetCursorPos(out p); lock (Clicks) { Clicks.Enqueue(p); if (Clicks.Count > 50) Clicks.Dequeue(); } }
        held = down; Thread.Sleep(8);
      }
    }) { IsBackground = true };
    listener.Start();
  }
  // For Pawsteps: waits a moment for the user's own click on a part of the window, and tells where that part is
  // now. Only a click on it is told, nothing about other clicks or keys.
  static object Watch(IntPtr h, Dictionary<string, object> o) {
    var spot = o.ContainsKey("spot") ? o["spot"] as Dictionary<string, object> : null; // a place in the window, for what was read from a picture
    var e = o.ContainsKey("ref") && o["ref"] != null ? Ref(o) : null;
    var button = GetSystemMetrics(23) != 0 ? 2 : 1; // for left-handed people the buttons are swapped
    var fresh = true.Equals(o["fresh"]);
    Listen(button); if (fresh) { lock (Clicks) Clicks.Clear(); object s; if (e != null && e.Current.IsOffscreen && e.TryGetCurrentPattern(ScrollItemPattern.Pattern, out s)) { try { ((ScrollItemPattern)s).ScrollIntoView(); Thread.Sleep(150); } catch (InvalidOperationException) { } } }
    RECT box = new RECT(); var gone = false; object item = null;
    try { if (e != null) { box = Place(h, e); item = Read(e); } else if (spot != null && !IsIconic(h)) { RECT w; GetWindowRect(h, out w); var x = w.L + Num(spot, "x"); var y = w.T + Num(spot, "y"); box = new RECT { L = x, T = y, R = x + Num(spot, "w"), B = y + Num(spot, "h") }; } } catch (ElementNotAvailableException) { gone = true; } catch (COMException) { gone = true; }
    var clicked = false; var until = Environment.TickCount + Convert.ToInt32(o["ms"]);
    while (!clicked) {
      lock (Clicks) { while (Clicks.Count > 0 && !clicked) { var p = Clicks.Dequeue(); int side = e != null ? 3 : 25, up = e != null ? 3 : 90; /* the symbol above a word belongs to it */ clicked = !fresh && (e != null || spot != null) && p.X >= box.L - side && p.X <= box.R + side && p.Y >= box.T - up && p.Y <= box.B + side && box.R > box.L && Same(h, WindowFromPoint(p)); } }
      if (clicked || Environment.TickCount - until >= 0) break;
      Thread.Sleep(12);
    }
    return new { clicked = clicked, front = Same(h, GetForegroundWindow()), blocked = !IsWindowEnabled(h), gone = gone, item = item, box = box.R > box.L ? (object)new { x = box.L, y = box.T, w = box.R - box.L, h = box.B - box.T } : null };
  }
  static RECT Place(IntPtr h, AutomationElement e) {
    var b = e.Current.BoundingRectangle; if (e.Current.IsOffscreen || b.IsEmpty || double.IsInfinity(b.X) || b.Width < 1) return new RECT();
    IntPtr own; POINT p; double x = b.X + b.Width / 2, y = b.Y + b.Height / 2, scale = 1;
    if (Real(h, e, out own, out p)) { RECT w; GetWindowRect(h, out w); var l = new POINT { X = w.L, Y = w.T }; var r = new POINT { X = w.R, Y = w.B }; PhysicalToLogicalPointForPerMonitorDPI(h, ref l); PhysicalToLogicalPointForPerMonitorDPI(h, ref r); scale = (double)(w.R - w.L) / Math.Max(1, r.X - l.X); x = p.X; y = p.Y; }
    double wide = b.Width * scale / 2, high = b.Height * scale / 2;
    return new RECT { L = (int)(x - wide), T = (int)(y - high), R = (int)(x + wide), B = (int)(y + high) };
  }
  class Aimed { public POINT p; public int sure = 2; public bool exact; public string other; public AutomationElement e; }
  static Aimed Aim(IntPtr h, Dictionary<string, object> o) {
    var a = new Aimed { e = o.ContainsKey("ref") && o["ref"] != null ? Ref(o) : null };
    try { a.p = Point(h, o); } catch (Wrong) {
      if (a.e == null || !a.e.Current.IsEnabled || !CanDo(a.e)) throw;
      RECT r; GetWindowRect(h, out r); a.p = new POINT { X = (r.L + r.R) / 2, Y = (r.T + r.B) / 2 }; a.sure = 0; return a;
    }
    if (a.e == null) { CheckPoint(h, a.p); return a; }
    IntPtr own; POINT real;
    if (Real(h, a.e, out own, out real)) { // the place is worked out, and only the program itself is asked to press it
      a.p = real; a.other = "another window"; a.sure = !Same(h, WindowFromPoint(real)) || CanDo(a.e) ? 0 : 1; a.exact = Same(h, WindowFromPoint(real));
      if (a.sure == 0 && !CanDo(a.e)) throw new Wrong("Something else covers that spot: " + Text(GetAncestor(WindowFromPoint(real), 3)) + ".");
      return a;
    }
    a.sure = Under(h, a.e, a.p, out a.other);
    if (a.sure == 0 && !CanDo(a.e)) throw new Wrong("Something else covers that spot: " + a.other + ".");
    return a;
  }
  static readonly AutomationPattern[] Doing = { SelectionItemPattern.Pattern, TogglePattern.Pattern, InvokePattern.Pattern, ExpandCollapsePattern.Pattern };
  static bool CanDo(AutomationElement e) { object p; return Doing.Any(d => e.TryGetCurrentPattern(d, out p)) || e.Current.IsKeyboardFocusable; }
  // Classic lists change what is marked, but the program hears of it only from a real click. So it is told the way Windows does.
  static void Tell(AutomationElement e) {
    var up = e; for (var i = 0; i < 6 && up != null && up.Current.NativeWindowHandle == 0; i++) up = TreeWalker.RawViewWalker.GetParent(up);
    if (up == null || up.Current.NativeWindowHandle == 0) return;
    var list = new IntPtr(up.Current.NativeWindowHandle); var name = Class(list).ToUpperInvariant(); IntPtr took;
    if (name.Contains("LISTBOX")) SendMessageTimeout(GetAncestor(list, 1), 0x111, new IntPtr(1 << 16 | (GetDlgCtrlID(list) & 0xFFFF)), list, 2, 1000, out took);
  }
  // Presses a button by asking the program, without the mouse. A dialog that comes up may keep it busy, so nobody waits for the end.
  static void Do(AutomationElement e) {
    Exception bad = null;
    var t = new Thread(() => { try {
      object p;
      if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { ((SelectionItemPattern)p).Select(); Tell(e); }
      else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) ((TogglePattern)p).Toggle();
      else if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) ((InvokePattern)p).Invoke();
      else if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) { var x = (ExpandCollapsePattern)p; if (x.Current.ExpandCollapseState == ExpandCollapseState.Expanded) x.Collapse(); else x.Expand(); }
      else e.SetFocus();
    } catch (Exception x) { bad = x; } }) { IsBackground = true };
    t.Start(); t.Join(1200);
    if (bad != null) throw new Wrong("The program did not take the click: " + bad.Message);
  }
  static void CheckPoint(IntPtr h, POINT p) {
    var under = WindowFromPoint(p);
    if (!Same(h, under)) throw new Wrong("Something else covers that spot: " + Text(GetAncestor(under, 3)) + ".");
  }
  static INPUT Key(int vk, int scan, uint flags) { var i = new INPUT { type = 1 }; i.u.key = new KEY { vk = (ushort)vk, scan = (ushort)scan, flags = flags }; return i; }
  static INPUT Mouse(uint flags, int data) { var i = new INPUT { type = 0 }; i.u.mouse = new MOUSE { flags = flags, data = (uint)data }; return i; }
  static void Send(INPUT[] list) { if (SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(INPUT))) != list.Length) throw new Wrong("Windows did not accept the input. The PC may be locked, or a window of an administrator may be in front."); }
  // The user may be holding a key or a mouse button right now.
  static void Quiet() {
    // 0x08 to 0x5C: letters, digits and all the others that would mix into what is typed here
    for (var i = 0; i < 100; i++) { if (!new[] { 1, 2, 4 }.Concat(Enumerable.Range(0x08, 0x55)).Concat(Enumerable.Range(0xBA, 0x26)).Any(k => (GetAsyncKeyState(k) & 0x8000) != 0)) return; Thread.Sleep(50); }
    throw new Wrong("A key or a mouse button is being held down.");
  }
  // The real pointer goes there for a moment and then back to where the user left it.
  static void At(IntPtr h, POINT p, INPUT[] input, int wait) {
    CheckFront(h); Quiet();
    POINT old; GetCursorPos(out old);
    SetCursorPos(p.X, p.Y); Thread.Sleep(30);
    try { CheckPoint(h, p); Send(input); Thread.Sleep(wait); } finally { SetCursorPos(old.X, old.Y); }
  }
  static void Click(IntPtr h, POINT p, string kind) {
    var one = kind == "right" ? new[] { Mouse(8, 0), Mouse(16, 0) } : new[] { Mouse(2, 0), Mouse(4, 0) };
    At(h, p, kind == "double" ? one.Concat(one).ToArray() : one, 60);
  }
  static void Scroll(IntPtr h, POINT p, int amount) { At(h, p, new[] { Mouse(0x800, amount * 120) }, 120); }
  static void Press(int[] keys) {
    Quiet();
    Func<int, uint> far = k => (k >= 0x21 && k <= 0x2E) || k == 0x5B || k >= 0xAD && k <= 0xB3 ? 1u : 0u;
    Send(keys.Select(k => Key(k, 0, far(k))).Concat(keys.Reverse().Select(k => Key(k, 0, far(k) | 2))).ToArray());
  }
  // Gives back the name of the field it went into, if there is one.
  static string Type(IntPtr h, string text, bool free) {
    var into = AutomationElement.FocusedElement; string where = null; object p;
    if (into != null && into.Current.IsPassword) throw new Wrong("PASSWORD");
    if (into != null) {
      var type = into.Current.ControlType;
      var takes = type == ControlType.Edit || type == ControlType.ComboBox || type == ControlType.Spinner || type == ControlType.Document && !(into.TryGetCurrentPattern(ValuePattern.Pattern, out p) && ((ValuePattern)p).Current.IsReadOnly);
      if (takes) where = Clean(into.Current.Name);
      else if (free) { // a window with fields, and none of them has the cursor: the text would go nowhere, or press buttons
        var fields = All(h).Where(n => !n.hidden && n.box == null && n.e.Cached.IsEnabled && (n.kind == "text field" || n.kind == "text area" || n.kind == "number field" || n.kind == "slider" || n.kind == "list box")).Select(n => n.name).Where(n => n != "").Distinct().Take(12).ToArray();
        if (fields.Length > 0) throw new Wrong("NOFIELD" + string.Join(", ", fields));
      }
    }
    text = text.Replace("\r\n", "\n");
    for (var i = 0; i < text.Length; i++) {
      if (i % 6 == 0) { CheckFront(h); Quiet(); Thread.Sleep(12); } // someone may have put another window in front
      var c = text[i];
      if (c == '\n') Press(new[] { 0x0D }); else if (c == '\t') Press(new[] { 0x09 }); else Send(new[] { Key(0, c, 4), Key(0, c, 6) });
    }
    return where;
  }
}`;

export const HANDS = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$plain = New-Object System.Text.UTF8Encoding($false)
$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $plain)
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $plain); $out.AutoFlush = $true
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Core, System.Drawing, System.Web.Extensions -TypeDefinition @'
${CODE}
'@
$out.WriteLine('{"ready":true}')
while ($null -ne ($line = $in.ReadLine())) {
  $o = $line | ConvertFrom-Json
  try {
    if ($o.op -eq 'apps') { $answer = ConvertTo-Json -Compress -Depth 4 @{ result = @(Get-StartApps | ForEach-Object { @{ name = "$($_.Name)"; id = "$($_.AppID)" } }) } }
    elseif ($o.op -eq 'open') { Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"shell:AppsFolder\\' + $o.app + '"'); $answer = '{"result":true}' }
    else { $answer = [CinderpandaHands]::Do($line) }
  } catch { $answer = ConvertTo-Json -Compress @{ error = "Windows could not do that: $($_.Exception.Message)" } }
  $out.WriteLine($answer)
}
`;
