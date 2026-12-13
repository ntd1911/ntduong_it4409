const { useCallback, useEffect, useMemo, useRef, useState } = React;

const API_SETTING = "rbac.apiBase";
const SESSION = "rbac.session";
const localHosts = ["localhost", "127.0.0.1", "[::1]"];
const has = (profile, permission) => profile.permissions.includes(permission);

function normalizeApiBase(value) {
  const url = new URL(value.trim());
  const localHttp = url.protocol === "http:" && localHosts.includes(url.hostname);
  if ((url.protocol !== "https:" && !localHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error("Nhập URL HTTPS của Backend hoặc địa chỉ HTTP chạy local.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/api/v1") ? path : `${path}/api/v1`;
  return url.href;
}

function initialApiBase() {
  const configured = document.querySelector('meta[name="rbac-api-base"]').content.trim();
  const isLocal = localHosts.includes(location.hostname);
  const fallback = isLocal
    ? `http://${location.hostname}:3001/api/v1`
    : `${location.origin}/api/v1`;
  for (const candidate of [localStorage.getItem(API_SETTING), !isLocal && configured, fallback]) {
    if (!candidate) continue;
    try {
      return normalizeApiBase(candidate);
    } catch {
      // Nếu cấu hình lưu trước đó không hợp lệ, thử địa chỉ mặc định tiếp theo.
    }
  }
  return fallback;
}

function readSession(baseURL) {
  try {
    const session = JSON.parse(sessionStorage.getItem(SESSION));
    return session?.baseURL === baseURL && typeof session.token === "string" ? session.token : null;
  } catch {
    return null;
  }
}

function createApi(baseURL, expireSession) {
  const client = axios.create({ baseURL, timeout: 20000 });
  // Token chỉ đi cùng request của Backend gắn với phiên hiện tại.
  client.interceptors.request.use((config) => {
    const token = readSession(baseURL);
    if (!config.skipSession && token) config.headers.set("Authorization", `Bearer ${token}`);
    return config;
  });
  client.interceptors.response.use((response) => response, (error) => {
    if (error.response?.status === 401 && !error.config?.skipSession && readSession(baseURL)) {
      expireSession();
    }
    return Promise.reject(error);
  });
  return client;
}

function errorMessage(error) {
  if (!error.response) {
    return axios.isAxiosError(error)
      ? "Không kết nối được Backend. Hãy kiểm tra địa chỉ API và cấu hình CORS."
      : error.message;
  }
  return error.response.data?.error?.message || "Backend trả về phản hồi không hợp lệ.";
}

function ErrorNotice({ message }) {
  return message ? <p className="notice" role="alert">{message}</p> : null;
}

function Brand({ title = "Phân quyền" }) {
  return <div className="brand"><span className="mark" aria-hidden="true">RBAC</span><span>{title}</span></div>;
}

function Login({ api, apiBase, changeApi, sessionNotice, onLogin }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [serverError, setServerError] = useState("");
  const [server, setServer] = useState(apiBase);

  async function signIn(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/auth/tokens", {
        grantType: "password", email: values.get("email").trim(), password: values.get("password"),
      }, { skipSession: true, timeout: 75000 });
      const { accessToken } = data;
      if (typeof accessToken !== "string" || !accessToken) throw new Error("Token không hợp lệ.");
      const profile = await api.get("/me", {
        skipSession: true, headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!Array.isArray(profile.data?.permissions)) throw new Error("Hồ sơ không hợp lệ.");
      onLogin(accessToken, profile.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function saveServer(event) {
    event.preventDefault();
    try {
      const url = normalizeApiBase(server);
      changeApi(url);
      setServer(url);
      setServerError("");
      setError("");
    } catch (err) {
      setServerError(err.message === "Invalid URL" ? "Địa chỉ Backend không hợp lệ." : err.message);
    }
  }

  return <main className="login-layout">
    <section className="login-card" aria-labelledby="login-title">
      <Brand />
      <h1 id="login-title">Đăng nhập</h1>
      <ErrorNotice message={error || sessionNotice} />
      <form onSubmit={signIn}>
        <label className="field"><span>Email</span><input name="email" type="email" autoComplete="username" required /></label>
        <label className="field"><span>Mật khẩu</span><input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="button primary" disabled={busy}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
      </form>
      <details className="server-settings">
        <summary>Cấu hình API</summary>
        <form onSubmit={saveServer}>
          <label className="field"><span>Địa chỉ Backend</span><input type="url" value={server} onChange={(event) => setServer(event.target.value)} required /></label>
          <ErrorNotice message={serverError} />
          <button className="button" disabled={busy}>Lưu địa chỉ</button>
        </form>
      </details>
    </section>
  </main>;
}

function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <h2 id="dialog-title">{title}</h2>
    {children}
  </dialog>;
}

function equalPermissions(before, after) {
  return before.length === after.length && before.every((code) => after.includes(code));
}

function RoleEditor({ api, profile, role, close, complete, stale, syncProfile }) {
  const [name, setName] = useState(role?.name || "");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState(role?.description ?? "");
  const [selected, setSelected] = useState(role?.permissions ?? []);
  const [catalog, setCatalog] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(has(profile, "permissions:read"));
  const canReadCatalog = has(profile, "permissions:read");

  useEffect(() => {
    if (!canReadCatalog) {
      setCatalogLoading(false);
      return;
    }
    const controller = new AbortController();
    async function loadCatalog() {
      try {
        const { data } = await api.get("/permissions", { signal: controller.signal });
        setCatalog(data.data);
      } catch (err) {
        if (!axios.isCancel(err)) {
          setError(errorMessage(err));
          if (err.response?.status === 403) await syncProfile();
        }
      } finally {
        if (!controller.signal.aborted) setCatalogLoading(false);
      }
    }
    loadCatalog();
    return () => controller.abort();
  }, [api, canReadCatalog, syncProfile]);

  const groups = new Map();
  for (const permission of catalog) {
    if (!groups.has(permission.resource)) groups.set(permission.resource, []);
    groups.get(permission.resource).push(permission);
  }

  function toggle(permission) {
    setSelected((previous) => previous.includes(permission)
      ? previous.filter((code) => code !== permission)
      : [...previous, permission]);
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setFieldErrors({});
    let metadataSaved = false;
    try {
      const fields = { name: name.trim(), description: description.trim() || null };
      if (!role) {
        await api.post("/roles", { ...fields, code: code.trim(), permissions: selected });
        complete("Đã thêm vai trò.");
        return;
      }

      // API tách cập nhật thông tin vai trò và thay toàn bộ bộ quyền.
      const path = `/roles/${encodeURIComponent(role.id)}`;
      const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
        value !== (role[key] ?? null)));
      if (Object.keys(changes).length > 0) {
        await api.patch(path, changes);
        metadataSaved = true;
      }
      if (!role.isSystem && !equalPermissions(role.permissions, selected)) {
        await api.put(`${path}/permissions`, { permissions: selected });
      }
      complete("Đã lưu vai trò.");
    } catch (err) {
      const messages = err.response?.data?.error?.details ?? [];
      setFieldErrors(Object.fromEntries(messages.map(({ field, message }) => [field, message])));
      setError(`${metadataSaved ? "Thông tin vai trò đã lưu. " : ""}${errorMessage(err)}`);
      if (metadataSaved || err.response?.status === 404) stale();
      if (err.response?.status === 403) await syncProfile();
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={role ? "Sửa vai trò" : "Thêm vai trò"} close={() => { if (!busy) close(); }}>
    <form onSubmit={save}>
      <ErrorNotice message={error} />
      {!role && <label className="field">
        <span>Mã vai trò</span><input value={code} pattern="[a-z][a-z0-9\-]{2,49}" onChange={(event) => setCode(event.target.value)} required />
        {fieldErrors.code && <span className="error-text">{fieldErrors.code}</span>}
      </label>}
      <label className="field">
        <span>Tên vai trò</span><input value={name} minLength="2" maxLength="100" onChange={(event) => setName(event.target.value)} required />
        {fieldErrors.name && <span className="error-text">{fieldErrors.name}</span>}
      </label>
      <label className="field"><span>Mô tả</span><textarea value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <div className="fields">
        <span className="field-label">Quyền</span>
        {role?.isSystem && <p className="muted">Bộ quyền hệ thống được giữ cố định.</p>}
        {catalogLoading && <p className="muted" role="status">Đang tải danh mục quyền…</p>}
        {!canReadCatalog && <p className="muted">Tài khoản không có quyền xem danh mục quyền.</p>}
        {fieldErrors.permissions && <p className="error-text">{fieldErrors.permissions}</p>}
        {groups.size > 0 && <div className="permission-grid">
          {[...groups].map(([resource, permissions]) => <fieldset key={resource} disabled={busy || role?.isSystem}>
            <legend>{resource}</legend>
            {permissions.map((permission) => <label className="permission-option" key={permission.code}>
              <input type="checkbox" checked={selected.includes(permission.code)} disabled={!has(profile, permission.code)} onChange={() => toggle(permission.code)} />
              <span title={permission.description}>{permission.code}</span>
            </label>)}
          </fieldset>)}
        </div>}
      </div>
      <div className="actions"><button type="button" className="button" onClick={close} disabled={busy}>Hủy</button><button className="button primary" disabled={busy || catalogLoading}>{busy ? "Đang lưu…" : "Lưu"}</button></div>
    </form>
  </Dialog>;
}

function DeleteRole({ api, role, close, complete, report, syncProfile }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function remove(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.delete(`/roles/${encodeURIComponent(role.id)}`);
      complete("Đã xóa vai trò.");
    } catch (err) {
      if (err.response?.status === 404) {
        report(errorMessage(err));
      } else {
        setError(errorMessage(err));
      }
      if (err.response?.status === 403) await syncProfile();
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Xóa vai trò" close={() => { if (!busy) close(); }}>
    <form onSubmit={remove}>
      <p>Xóa vai trò <strong>{role.name}</strong>?</p>
      <ErrorNotice message={error} />
      <div className="actions"><button type="button" className="button" onClick={close} disabled={busy}>Hủy</button><button className="button danger" disabled={busy}>{busy ? "Đang xóa…" : "Xóa vai trò"}</button></div>
    </form>
  </Dialog>;
}

function Roles({ api, profile, syncProfile }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ q: "", sort: "name", page: 1 });
  const [roles, setRoles] = useState([]);
  const [meta, setMeta] = useState({ totalPages: 1, totalItems: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(null);
  const [version, reload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    async function loadRoles() {
      try {
        const { data } = await api.get("/roles", { params: { ...filters, limit: 10 }, signal: controller.signal });
        if (filters.page > Math.max(1, data.meta.totalPages)) {
          setFilters((previous) => ({ ...previous, page: Math.max(1, data.meta.totalPages) }));
          return;
        }
        setRoles(data.data);
        setMeta(data.meta);
      } catch (err) {
        if (axios.isCancel(err)) return;
        setError(errorMessage(err));
        if (err.response?.status === 403) await syncProfile();
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadRoles();
    return () => controller.abort();
  }, [api, filters, version, syncProfile]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timeout);
  }, [notice]);

  const refresh = () => reload((previous) => previous + 1);
  const complete = (message) => { setModal(null); setActionError(""); setNotice(message); refresh(); syncProfile(); };

  return <section aria-labelledby="roles-title">
    <div className="page-title">
      <h1 id="roles-title">Vai trò</h1>
      {has(profile, "roles:create") && <button className="button primary" onClick={() => setModal({ type: "edit", role: null })}>+ Thêm vai trò</button>}
    </div>
    <div className="surface">
      <div className="toolbar">
        <form className="filter-actions" onSubmit={(event) => { event.preventDefault(); setFilters({ ...filters, q: search.trim(), page: 1 }); }}>
          <input type="search" aria-label="Tìm vai trò" placeholder="Tìm theo tên hoặc mã" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button className="button">Tìm</button>
        </form>
        <div className="filter-actions">
          <label htmlFor="role-sort">Sắp xếp</label>
          <select id="role-sort" value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value, page: 1 })}>
            <option value="name">Tên vai trò</option><option value="code">Mã vai trò</option><option value="-createdAt">Mới nhất</option>
          </select>
        </div>
      </div>
      <ErrorNotice message={actionError || error} />
      <div className="table-wrap" aria-busy={loading}>
        <table aria-label="Danh sách vai trò">
          <thead><tr><th>Mã</th><th>Tên vai trò</th><th>Quyền</th><th>Người dùng</th><th>Loại</th><th>Thao tác</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan="6" role="status">Đang tải vai trò…</td></tr>
              : roles.length === 0 ? <tr><td colSpan="6">{error ? "Chưa tải được danh sách." : "Không tìm thấy vai trò."}</td></tr>
              : roles.map((role) => <tr key={role.id}>
                <td><code>{role.code}</code></td>
                <td className="role-name"><strong>{role.name}</strong>{role.description && <p>{role.description}</p>}</td>
                <td><div className="badges">{role.permissions.slice(0, 4).map((permission) => <span className="badge" key={permission}>{permission}</span>)}
                  {role.permissions.length > 4 && <span className="badge neutral" title={role.permissions.slice(4).join(", ")}>+{role.permissions.length - 4}</span>}
                  <span className="badge neutral">{role.permissions.length} quyền</span>
                </div></td>
                <td>{role.userCount}</td>
                <td><span className="badge neutral">{role.isSystem ? "Hệ thống" : "Tùy chỉnh"}</span></td>
                <td><div className="actions">
                  {has(profile, "roles:update") && <button className="button" aria-label={`Sửa ${role.name}`} onClick={() => setModal({ type: "edit", role })}>Sửa</button>}
                  {!role.isSystem && has(profile, "roles:delete") && <button className="button danger" aria-label={`Xóa ${role.name}`} onClick={() => setModal({ type: "delete", role })}>Xóa</button>}
                </div></td>
              </tr>)}
          </tbody>
        </table>
      </div>
      <div className="pagination">
        <span>{meta.totalItems} vai trò · Trang {filters.page}/{meta.totalPages}</span>
        <div className="actions">
          <button className="button" disabled={loading || filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Trước</button>
          <button className="button" disabled={loading || filters.page >= meta.totalPages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Sau</button>
        </div>
      </div>
    </div>
    {notice && <div className="toast" role="status">{notice}</div>}
    {modal?.type === "edit" && <RoleEditor api={api} profile={profile} role={modal.role} close={() => setModal(null)} complete={complete} stale={refresh} syncProfile={syncProfile} />}
    {modal?.type === "delete" && <DeleteRole api={api} role={modal.role} close={() => setModal(null)} complete={complete} syncProfile={syncProfile} report={(message) => { setModal(null); refresh(); setActionError(message); }} />}
  </section>;
}

function Profile({ profile }) {
  return <section aria-labelledby="profile-title">
    <div className="page-title"><h1 id="profile-title">Hồ sơ của tôi</h1></div>
    <div className="surface padded">
      <dl className="profile-fields">
        <div><dt>Họ và tên</dt><dd>{profile.fullName}</dd></div>
        <div><dt>Email</dt><dd>{profile.email}</dd></div>
        <div><dt>Số điện thoại</dt><dd>{profile.phone ?? "Chưa cung cấp"}</dd></div>
        <div><dt>Vai trò</dt><dd>{profile.roles.map((role) => role.name).join(", ") || "Chưa có vai trò"}</dd></div>
      </dl>
      <h2 className="section-title">Quyền hiệu lực</h2>
      <div className="badges">{profile.permissions.length
        ? profile.permissions.map((code) => <span className="badge" key={code}>{code}</span>)
        : <span className="muted">Danh sách quyền trống.</span>}</div>
    </div>
  </section>;
}

function App() {
  const [apiBase, setApiBase] = useState(initialApiBase);
  const [profile, setProfile] = useState(null);
  const [checking, setChecking] = useState(() => Boolean(readSession(initialApiBase())));
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("users");

  const expireSession = useCallback(() => {
    sessionStorage.removeItem(SESSION);
    setProfile(null);
    setNotice("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
  }, []);
  const api = useMemo(() => createApi(apiBase, expireSession), [apiBase, expireSession]);

  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      const token = readSession(apiBase);
      if (token) {
        try {
          const { data } = await api.get("/me", { signal: controller.signal });
          if (!Array.isArray(data?.permissions)) throw new Error("Hồ sơ không hợp lệ.");
          if (!controller.signal.aborted) setProfile(data);
        } catch (err) {
          if (!axios.isCancel(err) && err.response?.status !== 401) setNotice(errorMessage(err));
        }
      }
      if (!controller.signal.aborted) setChecking(false);
    }
    restore();
    return () => controller.abort();
  }, [api, apiBase]);

  const syncProfile = useCallback(async () => {
    try {
      const { data } = await api.get("/me");
      if (readSession(apiBase) && Array.isArray(data?.permissions)) setProfile(data);
    } catch {
      // Interceptor quản lý 401. Giữ hồ sơ hiện tại nếu mạng gián đoạn.
    }
  }, [api, apiBase]);

  function changeApi(url) {
    if (url !== apiBase) sessionStorage.removeItem(SESSION);
    localStorage.setItem(API_SETTING, url);
    setApiBase(url);
    setNotice("");
  }

  function onLogin(token, currentProfile) {
    sessionStorage.setItem(SESSION, JSON.stringify({ baseURL: apiBase, token }));
    setProfile(currentProfile);
    setTab(has(currentProfile, "users:read") ? "users" : has(currentProfile, "roles:read") ? "roles" : "profile");
    setNotice("");
  }

  function signOut() {
    sessionStorage.removeItem(SESSION);
    setProfile(null);
    setNotice("");
  }

  if (checking) return <p className="startup" role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (!profile) return <Login api={api} apiBase={apiBase} changeApi={changeApi} sessionNotice={notice} onLogin={onLogin} />;

  const canReadRoles = has(profile, "roles:read");
  const canReadUsers = has(profile, "users:read");
  const currentTab = tab === "users" && canReadUsers ? "users" : tab === "roles" && canReadRoles ? "roles" : "profile";
  return <div className="app-shell">
    <header className="app-header">
      <div className="topbar">
        <div className="header-info">
          <Brand title="Quản lý người dùng và phân quyền" />
          <div className="identity"><strong>{profile.fullName}</strong><span className="identity-email">{profile.email}</span>
            <div className="badges">{profile.roles.map((role) => <span className="badge" key={role.id}>{role.name}</span>)}</div>
          </div>
        </div>
        <button className="button" onClick={signOut}>Đăng xuất</button>
      </div>
      <nav className="app-nav" aria-label="Quản lý phân quyền">
        {canReadUsers && <button className="nav-button" aria-current={currentTab === "users" ? "page" : undefined} onClick={() => setTab("users")}>Người dùng</button>}
        {canReadRoles && <button className="nav-button" aria-current={currentTab === "roles" ? "page" : undefined} onClick={() => setTab("roles")}>Vai trò</button>}
        <button className="nav-button" aria-current={currentTab === "profile" ? "page" : undefined} onClick={() => setTab("profile")}>Hồ sơ của tôi</button>
      </nav>
    </header>
    <main className="main">
      {currentTab === "users" && <Users api={api} profile={profile} syncProfile={syncProfile} />}
      {currentTab === "roles" && <Roles api={api} profile={profile} syncProfile={syncProfile} />}
      {currentTab === "profile" && <Profile profile={profile} />}
    </main>
  </div>;
}

ReactDOM.createRoot(document.getElementById("app")).render(<App />);
