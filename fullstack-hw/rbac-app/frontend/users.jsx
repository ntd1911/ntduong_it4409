// Đọc toàn bộ danh mục để bộ lọc và các modal luôn thấy đủ vai trò.
async function readRoles(api, signal) {
  const options = (page) => ({ params: { page, limit: 100 }, signal });
  const { data } = await api.get("/roles", options(1));
  const pages = await Promise.all(Array.from({ length: data.meta.totalPages - 1 }, (_, n) =>
    api.get("/roles", options(n + 2))));
  return data.data.concat(pages.flatMap(({ data: result }) => result.data));
}

function RoleChoices({ roles, selected, update, profile, own = false, busy = false }) {
  return <fieldset className="role-options" disabled={busy}>
    <legend>Vai trò</legend>
    {roles.map((role) => {
      const checked = selected.includes(role.id);
      const exceeds = role.permissions.some((code) => !has(profile, code));
      const selfRemoval = own && profile.roles.some(({ id }) => id === role.id);
      return <label className="permission-option" key={role.id}>
        <input type="checkbox" checked={checked} disabled={exceeds || selfRemoval}
          onChange={() => update(checked ? selected.filter((id) => id !== role.id) : [...selected, role.id])} />
        <span>{role.name} ({role.permissions.length} quyền){exceeds ? " — vượt quyền" : selfRemoval ? " — vai trò của bạn" : ""}</span>
      </label>;
    })}
    {roles.length === 0 && <p className="muted">Danh mục vai trò trống hoặc chưa được tải.</p>}
  </fieldset>;
}

function UserEditor({ api, profile, user, roles, close, complete, onFailure }) {
  const [values, setValues] = useState({ email: user?.email ?? "", fullName: user?.fullName ?? "", phone: user?.phone ?? "", password: "" });
  const [selected, setSelected] = useState([]);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canAssign = !user && has(profile, "roles:assign") && has(profile, "roles:read");

  async function save(event) {
    event.preventDefault();
    const fields = { email: values.email.trim().toLowerCase(), fullName: values.fullName.trim(), phone: values.phone.trim() || null };
    const invalid = {};
    if (!/^\S+@\S+\.\S+$/.test(fields.email)) invalid.email = "Nhập email hợp lệ.";
    if (fields.fullName.length < 2 || fields.fullName.length > 100) invalid.fullName = "Họ tên cần từ 2 đến 100 ký tự.";
    if (fields.phone && !/^\+[1-9]\d{7,14}$/.test(fields.phone)) invalid.phone = "Nhập số theo định dạng quốc tế, ví dụ +84912345678.";
    const password = values.password.trim();
    if (!user && !/^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/.test(password)) {
      invalid.password = "Dùng ít nhất 8 ký tự, có chữ hoa, số và ký tự đặc biệt.";
    }
    setErrors(invalid);
    setError("");
    if (Object.keys(invalid).length) return;
    setBusy(true);
    try {
      if (user) {
        // PATCH chỉ gửi các trường thực sự thay đổi.
        const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== (user[key] ?? null)));
        if (Object.keys(changes).length) await api.patch(`/users/${encodeURIComponent(user.id)}`, changes);
      } else {
        await api.post("/users", { ...fields, password, ...(canAssign && selected.length ? { roleIds: selected } : {}) });
      }
      complete(user ? "Đã lưu người dùng." : "Đã thêm người dùng.");
    } catch (err) {
      const details = err.response?.data?.error?.details ?? [];
      const messages = Object.fromEntries(details.map(({ field, message }) => [field, message]));
      if (err.response?.data?.error?.code === "EMAIL_ALREADY_EXISTS") messages.email = errorMessage(err);
      setErrors(messages);
      if (!Object.keys(messages).length) setError(errorMessage(err));
      await onFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={user ? "Sửa người dùng" : "Thêm người dùng"} close={() => { if (!busy) close(); }}>
    <form onSubmit={save} noValidate>
      <ErrorNotice message={error} />
      {[["email", "Email", "email"], ["fullName", "Họ tên", "text"], ["phone", "Số điện thoại", "tel"], ...(!user ? [["password", "Mật khẩu", "password"]] : [])].map(([key, label, type]) =>
        <label className="field" key={key}><span>{label}</span>
          <input value={values[key]} type={type} autoComplete={key === "password" ? "new-password" : undefined} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `user-error-${key}` : undefined} onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
          {errors[key] && <span id={`user-error-${key}`} className="error-text">{errors[key]}</span>}
        </label>)}
      {canAssign && <RoleChoices roles={roles} selected={selected} update={setSelected} profile={profile} busy={busy} />}
      {errors.roleIds && <p className="error-text">{errors.roleIds}</p>}
      <div className="actions"><button type="button" className="button" disabled={busy} onClick={close}>Hủy</button><button className="button primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button></div>
    </form>
  </Dialog>;
}

function AssignRoles({ api, profile, user, roles, close, complete, refresh, onFailure }) {
  const [original, setOriginal] = useState(user.roles.map(({ id }) => id));
  const [selected, setSelected] = useState(original);
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    const changes = selected.filter((id) => !original.includes(id)).map((id) => ({ id, add: true }))
      .concat(original.filter((id) => !selected.includes(id)).map((id) => ({ id, add: false })));
    const results = await Promise.allSettled(changes.map(({ id, add }) =>
      api.request({ method: add ? "PUT" : "DELETE", url: `/users/${encodeURIComponent(user.id)}/roles/${encodeURIComponent(id)}` })));
    const failed = [];
    const current = new Set(original);
    for (const [index, result] of results.entries()) {
      const { id, add } = changes[index];
      if (result.status === "fulfilled") {
        if (add) current.add(id); else current.delete(id);
      } else {
        failed.push(`${roles.find((role) => role.id === id)?.name ?? id} — ${errorMessage(result.reason)}`);
      }
    }
    setOriginal([...current]);
    setErrors(failed);
    setBusy(false);
    if (!failed.length) complete("Đã lưu vai trò.");
    else {
      refresh();
      const stale = results.find((result) => result.status === "rejected" && [403, 404].includes(result.reason.response?.status));
      if (stale) await onFailure(stale.reason);
    }
  }

  return <Dialog title={`Vai trò của ${user.fullName}`} close={() => { if (!busy) close(); }}>
    <form onSubmit={save}>
      {errors.map((text) => <ErrorNotice key={text} message={text} />)}
      <RoleChoices roles={roles} selected={selected} update={setSelected} profile={profile} own={user.id === profile.id} busy={busy} />
      <div className="actions"><button type="button" className="button" disabled={busy} onClick={close}>Hủy</button><button className="button primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button></div>
    </form>
  </Dialog>;
}

function Users({ api, profile, syncProfile }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ q: "", roleId: "", status: "", page: 1, limit: 10 });
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [meta, setMeta] = useState({ totalItems: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const canReadRoles = has(profile, "roles:read");
  const refresh = () => setReload((value) => value + 1);

  useEffect(() => {
    const timer = setTimeout(() => {
      const q = search.trim().length >= 2 ? search.trim() : "";
      setFilters((current) => current.q === q ? current : { ...current, q, page: 1 });
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!canReadRoles) return;
    const controller = new AbortController();
    async function load() {
      try { setRoles(await readRoles(api, controller.signal)); setCatalogError(""); }
      catch (err) {
        if (!axios.isCancel(err)) setCatalogError(errorMessage(err));
        if (err.response?.status === 403) await syncProfile();
      }
    }
    load();
    return () => controller.abort();
  }, [api, canReadRoles, syncProfile]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    async function load() {
      try {
        const params = { ...filters, roleId: canReadRoles ? filters.roleId : "" };
        const { data } = await api.get("/users", { params: Object.fromEntries(Object.entries(params).filter(([, value]) => value !== "")), signal: controller.signal });
        if (data.meta.totalPages < filters.page) {
          setFilters((current) => ({ ...current, page: Math.max(1, data.meta.totalPages) }));
          return;
        }
        setUsers(data.data);
        setMeta(data.meta);
      } catch (err) {
        if (!axios.isCancel(err)) setError(errorMessage(err));
        if (err.response?.status === 403) await syncProfile();
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [api, canReadRoles, filters, reload, syncProfile]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const change = (key, value) => { setError(""); setFilters((current) => ({ ...current, [key]: value, page: key === "page" ? value : 1 })); };
  const close = () => { if (!busy) setModal(null); };
  function complete(message) { setModal(null); setError(""); setNotice(message); refresh(); syncProfile(); }
  async function onFailure(err) {
    if (err.response?.status === 404) { setModal(null); setError(errorMessage(err)); refresh(); }
    if (err.response?.status === 403) await syncProfile();
  }
  async function updateStatus(user) {
    setBusy(true); setError("");
    try {
      const status = user.status === "locked" ? "active" : "locked";
      await api.patch(`/users/${encodeURIComponent(user.id)}`, { status });
      complete(status === "locked" ? "Đã khóa tài khoản." : "Đã mở khóa tài khoản.");
    } catch (err) { setError(errorMessage(err)); await onFailure(err); }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setError("");
    try { await api.delete(`/users/${encodeURIComponent(modal.user.id)}`); complete("Đã xóa người dùng."); }
    catch (err) { setModal(null); setError(errorMessage(err)); await onFailure(err); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="users-title">
    <div className="page-title"><h1 id="users-title">Người dùng</h1>{has(profile, "users:create") &&
      <button className="button primary" onClick={() => setModal({ type: "edit", user: null })}>+ Thêm người dùng</button>}</div>
    <div className="surface">
      <div className="toolbar"><div className="filter-actions">
        <input type="search" aria-label="Tìm người dùng" placeholder="Tìm theo họ tên hoặc email" value={search} onChange={(event) => { setError(""); setSearch(event.target.value); }} />
        <select aria-label="Lọc trạng thái" value={filters.status} onChange={(event) => change("status", event.target.value)}>
          <option value="">Mọi trạng thái</option><option value="active">Hoạt động</option><option value="locked">Bị khóa</option>
        </select>
        {canReadRoles && <select aria-label="Lọc vai trò" value={filters.roleId} onChange={(event) => change("roleId", event.target.value)}>
          <option value="">Mọi vai trò</option>{roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
        </select>}
      </div></div>
      <ErrorNotice message={error || catalogError} />
      <div className="table-wrap" aria-busy={loading}>
        <table aria-label="Danh sách người dùng"><thead><tr><th>STT</th><th>Họ tên</th><th>Email</th><th>Vai trò</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>{loading ? <tr><td colSpan="6" role="status">Đang tải người dùng…</td></tr> : users.length === 0 ? <tr><td colSpan="6">Không tìm thấy người dùng.</td></tr> : users.map((user, index) => {
            const own = user.id === profile.id;
            return <tr key={user.id}>
              <td>{(filters.page - 1) * filters.limit + index + 1}</td><td><strong>{user.fullName}</strong>{own && <span className="muted"> (bạn)</span>}</td><td className="identity-email">{user.email}</td>
              <td><div className="badges">{user.roles.map(({ id, name }) => <span key={id} className="badge">{name}</span>)}</div></td>
              <td><span className={`badge ${user.status === "locked" ? "neutral" : "active-badge"}`}>{user.status === "locked" ? "Bị khóa" : "Hoạt động"}</span></td>
              <td><div className="actions user-actions">
                {has(profile, "users:update") && <button className="button" onClick={() => setModal({ type: "edit", user })} disabled={busy}>Sửa</button>}
                {has(profile, "roles:assign") && canReadRoles && <button className="button" onClick={() => setModal({ type: "assign", user })} disabled={busy}>Vai trò</button>}
                {has(profile, "users:update") && <button className="button" onClick={() => updateStatus(user)} disabled={own || busy}>{user.status === "locked" ? "Mở khóa" : "Khóa"}</button>}
                {has(profile, "users:delete") && <button className="button danger" onClick={() => setModal({ type: "delete", user })} disabled={own || busy}>Xóa</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <div className="pagination"><label className="filter-actions">Dòng/trang <select value={filters.limit} onChange={(event) => change("limit", Number(event.target.value))}>{[5, 10, 20].map((limit) => <option key={limit}>{limit}</option>)}</select></label>
        <span>{meta.totalItems} người dùng · Trang {filters.page}/{meta.totalPages}</span>
        <div className="actions"><button className="button" disabled={loading || filters.page <= 1} onClick={() => change("page", filters.page - 1)}>Trước</button><button className="button" disabled={loading || filters.page >= meta.totalPages} onClick={() => change("page", filters.page + 1)}>Sau</button></div>
      </div>
    </div>
    {notice && <div className="toast" role="status">{notice}</div>}
    {modal?.type === "edit" && <UserEditor api={api} profile={profile} user={modal.user} roles={roles} close={close} complete={complete} onFailure={onFailure} />}
    {modal?.type === "assign" && <AssignRoles api={api} profile={profile} user={modal.user} roles={roles} close={close} complete={complete} refresh={refresh} onFailure={onFailure} />}
    {modal?.type === "delete" && <Dialog title="Xóa người dùng" close={close}><div className="fields"><p>Xóa tài khoản <strong>{modal.user.email}</strong>?</p><div className="actions"><button className="button" disabled={busy} onClick={close}>Hủy</button><button className="button danger" disabled={busy} onClick={remove}>Xác nhận xóa</button></div></div></Dialog>}
  </section>;
}
