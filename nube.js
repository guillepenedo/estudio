// Estudio en la nube: las mismas rutas /api del servidor de la compu (scripts/estudio.py),
// pero leyendo y escribiendo directo en el repo de GitHub. Así anda en el celu, sin compu.
// Respeta las mismas reglas que el servidor: RAW/ y las carpetas ocultas no se escriben,
// las letras de GUILLE/letras no se pisan, lo tirado va textual a BANDEJA/ y GUILLE/descargas/.
// Cada guardado es un commit en GitHub; en la compu se trae con `git pull`.
"use strict";

const Nube = (() => {
  const DUENO = "guillepenedo", REPO = "cerebro-literario", RAMA = "main";
  const API = window.NUBE_API || "https://api.github.com";
  const enURL = (ruta) => ruta.split("/").map(encodeURIComponent).join("/");
  const NO_LISTAR = new Set(["RAW", ".txt-cache", "estudio", "scripts", "tablas"]);
  const NO_ESCRIBIR = NO_LISTAR;

  // en la compu (localhost) manda el servidor de Python; en cualquier otro lado, GitHub
  const activa = !["localhost", "127.0.0.1"].includes(location.hostname) || !!window.NUBE_API;

  const textos = new Map(); // ruta -> texto
  const shas = new Map();   // ruta -> sha del blob en GitHub
  const fechas = new Map(); // ruta -> segundos del último commit que la tocó

  const leerLocal = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const guardarLocal = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } };
  const token = () => leerLocal("gh-token");

  // ——— GitHub ———
  class SinPermiso extends Error {}

  async function gh(metodo, camino, cuerpo) {
    const r = await fetch(API + camino, {
      method: metodo,
      cache: "no-store",
      headers: { Authorization: "Bearer " + token(), Accept: "application/vnd.github+json", ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (r.status === 401) throw new SinPermiso("GitHub no acepta el token");
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.message || "GitHub respondió " + r.status); e.status = r.status; throw e; }
    return j;
  }

  async function gql(consulta) {
    const j = await gh("POST", "/graphql", { query: consulta });
    if (j.errors && !j.data) throw new Error(j.errors[0].message);
    return j.data;
  }

  const enBloques = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

  // ——— texto ↔ base64 (UTF-8) ———
  function aBase64(texto) {
    const bytes = new TextEncoder().encode(texto);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const deBase64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

  // ——— caché en el teléfono (IndexedDB): no bajar de nuevo lo que no cambió ———
  function abrirCache() {
    return new Promise((ok) => {
      try {
        const pedido = indexedDB.open("estudio-nube", 1);
        pedido.onupgradeneeded = () => pedido.result.createObjectStore("cache");
        pedido.onsuccess = () => ok(pedido.result);
        pedido.onerror = () => ok(null);
      } catch (e) { ok(null); }
    });
  }
  async function leerCache() {
    const db = await abrirCache();
    if (!db) return null;
    return new Promise((ok) => {
      try {
        const p = db.transaction("cache").objectStore("cache").get("todo");
        p.onsuccess = () => ok(p.result || null);
        p.onerror = () => ok(null);
      } catch (e) { ok(null); }
    });
  }
  async function escribirCache() {
    const db = await abrirCache();
    if (!db) return;
    const todo = { porRuta: {} };
    for (const [ruta, sha] of shas) if (textos.has(ruta)) todo.porRuta[ruta] = [sha, textos.get(ruta), fechas.get(ruta) || 0];
    try { db.transaction("cache", "readwrite").objectStore("cache").put(todo, "todo"); } catch (e) { /* no importa */ }
  }

  // ——— cargar el cerebro entero ———
  let alProgresar = () => {};
  let cargado = null;

  async function cargar() {
    const arbol = await gh("GET", `/repos/${DUENO}/${REPO}/git/trees/${RAMA}?recursive=1`);
    const rutas = arbol.tree.filter((x) => x.type === "blob" && x.path.endsWith(".md")).filter((x) => {
      const partes = x.path.split("/");
      return !NO_LISTAR.has(partes[0]) && !partes.slice(0, -1).some((p) => p.startsWith("."));
    });
    const previo = (await leerCache())?.porRuta || {};
    textos.clear(); shas.clear();
    const faltan = [], sinFecha = [];
    for (const { path, sha } of rutas) {
      shas.set(path, sha);
      const c = previo[path];
      if (c && c[0] === sha) { textos.set(path, c[1]); fechas.set(path, c[2]); }
      else { faltan.push(path); sinFecha.push(path); }
    }
    let hechos = rutas.length - faltan.length;
    alProgresar(hechos, rutas.length);
    // los textos que faltan, de a 50 por pedido
    for (const bloque of enBloques(faltan, 50)) {
      const campos = bloque.map((ruta, i) => `b${i}: object(oid: "${shas.get(ruta)}") { ... on Blob { text } }`).join("\n");
      const d = await gql(`{ repository(owner: "${DUENO}", name: "${REPO}") { ${campos} } }`);
      bloque.forEach((ruta, i) => textos.set(ruta, d.repository["b" + i]?.text ?? ""));
      hechos += bloque.length;
      alProgresar(hechos, rutas.length);
    }
    // cuándo se tocó cada una por última vez (el último commit que la cambió)
    for (const bloque of enBloques(sinFecha, 40)) {
      const campos = bloque.map((ruta, i) => `h${i}: history(first: 1, path: ${JSON.stringify(ruta)}) { nodes { committedDate } }`).join("\n");
      const d = await gql(`{ repository(owner: "${DUENO}", name: "${REPO}") { object(expression: "${RAMA}") { ... on Commit { ${campos} } } } }`);
      bloque.forEach((ruta, i) => {
        const f = d.repository.object?.["h" + i]?.nodes?.[0]?.committedDate;
        fechas.set(ruta, f ? Date.parse(f) / 1000 : 0);
      });
    }
    await escribirCache();
  }

  // ——— lo mismo que hace scripts/estudio.py ———
  const hoyISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const horaMin = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
  const horaConPuntos = (d = new Date()) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  function slug(texto, largo = 50) {
    const t = texto.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return t.slice(0, largo).replace(/-+$/, "") || "sin-titulo";
  }

  function frontmatter(texto) {
    if (!texto.startsWith("---\n")) return {};
    const fin = texto.indexOf("\n---", 4);
    if (fin === -1) return {};
    const datos = {};
    for (const linea of texto.slice(4, fin).split("\n")) {
      const m = linea.match(/^([\w-]+):\s*(.*?)\s*(#.*)?$/);
      if (!m) continue;
      let valor = m[2];
      if (valor.startsWith("[") && valor.endsWith("]") && !valor.startsWith("[[")) {
        valor = valor.slice(1, -1).split(",").filter((v) => v.trim()).map((v) => v.trim().replace(/^["']+|["']+$/g, ""));
      } else {
        valor = valor.replace(/^["']+|["']+$/g, "");
      }
      datos[m[1]] = valor;
    }
    return datos;
  }

  function resumen(ruta) {
    const texto = textos.get(ruta) || "";
    const fm = frontmatter(texto);
    const nombre = ruta.split("/").pop().slice(0, -3);
    const titulo = fm.title || (texto.match(/^# (.+)$/m) || [])[1] || nombre;
    const enlaces = [...new Set([...texto.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].split("|")[0].split("#")[0].trim()))].sort();
    return { ruta, nombre, carpeta: ruta.includes("/") ? ruta.slice(0, ruta.lastIndexOf("/")) : "", titulo, mtime: fechas.get(ruta) || 0, fm, enlaces };
  }

  const ordenadas = () => [...shas.keys()].filter((r) => textos.has(r)).sort();

  function rutaSegura(rel, paraEscribir = false) {
    const partes = [];
    for (const p of String(rel).split("/")) {
      if (p === "" || p === ".") continue;
      if (p === "..") { if (!partes.length) throw new Error("ruta fuera del cerebro"); partes.pop(); } else partes.push(p);
    }
    const ruta = partes.join("/");
    if (!ruta || !ruta.endsWith(".md")) throw new Error("ruta fuera del cerebro");
    if (paraEscribir && (NO_ESCRIBIR.has(partes[0]) || partes[0].startsWith("."))) throw new Error(`${partes[0]}/ es de solo lectura`);
    return ruta;
  }

  function destinoLibre(carpeta, nombre) {
    let destino = `${carpeta}/${nombre}.md`;
    for (let n = 2; shas.has(destino); n++) destino = `${carpeta}/${nombre}-${n}.md`;
    return destino;
  }

  async function traer(ruta) {
    const j = await gh("GET", `/repos/${DUENO}/${REPO}/contents/${enURL(ruta)}?ref=${RAMA}`);
    const texto = deBase64(j.content || "");
    if (shas.get(ruta) !== j.sha) { shas.set(ruta, j.sha); textos.set(ruta, texto); escribirCache(); }
    return texto;
  }

  // escribe el archivo con un commit; si alguien lo cambió en el medio, gana lo de acá (es lo que Guille ve)
  async function escribir(ruta, texto, mensaje) {
    const camino = `/repos/${DUENO}/${REPO}/contents/${enURL(ruta)}`;
    const cuerpo = (sha) => ({ message: mensaje, content: aBase64(texto), branch: RAMA, ...(sha ? { sha } : {}) });
    let j;
    try {
      j = await gh("PUT", camino, cuerpo(shas.get(ruta)));
    } catch (e) {
      if (![409, 422].includes(e.status)) throw e;
      const actual = await gh("GET", `${camino}?ref=${RAMA}`).catch(() => null);
      j = await gh("PUT", camino, cuerpo(actual?.sha));
    }
    shas.set(ruta, j.content.sha);
    textos.set(ruta, texto);
    fechas.set(ruta, Date.now() / 1000);
    escribirCache();
    return { ruta };
  }

  function buscar(consulta) {
    const plano = (t) => t.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
    const buscado = plano(consulta.trim());
    if (buscado.length < 2) return [];
    const resultados = [];
    for (const ruta of ordenadas()) {
      const texto = textos.get(ruta);
      const pos = plano(texto).indexOf(buscado);
      if (pos === -1) continue;
      // la posición en el texto plano casi siempre coincide; si hay tildes compuestas puede correrse un poco
      resultados.push({ ruta, titulo: resumen(ruta).titulo, fragmento: texto.slice(Math.max(0, pos - 60), pos + 100).replace(/\n/g, " ") });
    }
    return resultados.slice(0, 40);
  }

  async function guardar(d) {
    const ruta = rutaSegura(d.ruta, true);
    if (ruta.startsWith("GUILLE/letras/") && shas.has(ruta)) throw new Error("las versiones de GUILLE/letras no se pisan: guardá una versión nueva");
    if (typeof d.contenido !== "string") throw new Error("pedido incompleto: contenido");
    return escribir(ruta, d.contenido, `estudio (celu): edita ${ruta}`);
  }

  async function nuevaVersion(d) {
    const base = rutaSegura(d.base);
    if (!base.startsWith("GUILLE/letras/")) throw new Error("solo las letras de GUILLE/letras tienen versiones");
    const carpeta = base.slice(0, base.lastIndexOf("/"));
    const fm = frontmatter(textos.get(base) ?? await traer(base));
    const cancion = String(fm.cancion || "").replace(/^[\[\]]+|[\[\]]+$/g, "") || carpeta.split("/").pop();
    const hoy = hoyISO();
    const etiqueta = String(d.etiqueta || "").trim() || "version";
    const tituloCancion = String(fm.title || cancion).split(" — ")[0];
    const destino = destinoLibre(carpeta, `${cancion}-${hoy}-${slug(etiqueta, 30)}`);
    const letra = String(d.letra).replace(/\n+$/, "");
    const texto = "---\n"
      + `title: "${tituloCancion} — ${etiqueta}"\n`
      + "tipo: version\n"
      + `cancion: "[[${cancion}]]"\n`
      + `fecha: ${hoy}\n`
      + "procedencia: textual\n"
      + "---\n\n"
      + `# ${tituloCancion} — ${etiqueta}\n\n`
      + "> Texto de Guille, escrito en el estudio. La IA no edita este archivo.\n\n"
      + "## Letra\n\n"
      + "```\n" + letra + "\n```\n";
    return escribir(destino, texto, `estudio (celu): nueva versión ${destino}`);
  }

  async function aBandeja(d) {
    const texto = String(d.texto || "");
    if (!texto.trim()) throw new Error("texto vacío");
    const ahora = new Date();
    const primera = texto.split("\n").find((l) => l.trim()) || "";
    const destino = destinoLibre("BANDEJA", `${hoyISO(ahora)}-${horaMin(ahora)}-${d.tipo || "idea"}-${slug(primera, 40)}`);
    return escribir(destino, texto.endsWith("\n") ? texto : texto + "\n", `estudio (celu): a la bandeja ${destino}`);
  }

  async function descarga(d) {
    const texto = String(d.descarga || ""), borrador = String(d.borrador || "");
    if (!(texto + borrador).trim()) throw new Error("texto vacío");
    if ((texto + borrador).includes("```")) throw new Error("no se pueden usar tres comillas invertidas seguidas");
    let destino, fecha;
    if (d.ruta) {
      destino = rutaSegura(d.ruta, true);
      if (!destino.startsWith("GUILLE/descargas/") || !shas.has(destino)) throw new Error("solo se reescriben descargas que ya existen");
      fecha = frontmatter(textos.get(destino) ?? await traer(destino)).fecha || "";
    } else {
      const ahora = new Date();
      fecha = `${hoyISO(ahora)} ${horaConPuntos(ahora)}`;
      const primera = (texto || borrador).split("\n").find((l) => l.trim()) || "";
      destino = destinoLibre("GUILLE/descargas", `descarga-${hoyISO(ahora)}-${horaMin(ahora)}-${slug(primera, 40)}`);
    }
    const contenido = "---\n"
      + `title: "Lo que me pasa — ${fecha}"\n`
      + "tipo: descarga\n"
      + `fecha: "${fecha}"\n`
      + "procedencia: textual\n"
      + "---\n\n"
      + `# Lo que me pasa — ${fecha}\n\n`
      + "> Escrito por Guille en el estudio, tal cual. La IA no edita este archivo.\n\n"
      + "## Descarga\n\n```\n" + texto.replace(/\n+$/, "") + "\n```\n\n"
      + "## Borrador\n\n```\n" + borrador.replace(/\n+$/, "") + "\n```\n";
    return escribir(destino, contenido, `estudio (celu): lo que me pasa ${destino}`);
  }

  // la misma forma que fetch("/api/...") contra el servidor de la compu
  async function api(url, datos) {
    const u = new URL(url, location.href);
    try {
      if (!datos) {
        if (u.pathname === "/api/paginas") {
          cargado = cargado || cargar();
          try { await cargado; } finally { cargado = null; }
          return ordenadas().map(resumen);
        }
        if (u.pathname === "/api/pagina") {
          const ruta = rutaSegura(u.searchParams.get("ruta"));
          return { contenido: await traer(ruta).catch((e) => { if (textos.has(ruta)) return textos.get(ruta); throw e; }) };
        }
        if (u.pathname === "/api/buscar") return buscar(u.searchParams.get("q") || "");
      } else {
        if (u.pathname === "/api/pagina") return await guardar(datos);
        if (u.pathname === "/api/version") return await nuevaVersion(datos);
        if (u.pathname === "/api/bandeja") return await aBandeja(datos);
        if (u.pathname === "/api/descarga") return await descarga(datos);
        if (u.pathname === "/api/mirada") return { error: "«Una mirada» por ahora anda solo en la compu." };
      }
      throw new Error("no existe");
    } catch (e) {
      if (e instanceof SinPermiso) { guardarLocal("gh-token", null); setTimeout(() => location.reload(), 1500); throw new Error("GitHub no acepta el token; volvé a ponerlo"); }
      if (e instanceof TypeError) throw new Error("sin conexión con GitHub");
      throw e;
    }
  }

  // prueba el token antes de guardarlo
  async function entrar(nuevo) {
    guardarLocal("gh-token", nuevo.trim());
    try {
      const repo = await gh("GET", `/repos/${DUENO}/${REPO}`);
      if (repo.permissions && !repo.permissions.push) throw new Error("el token puede leer pero no escribir: dale permiso de «Contents: Read and write»");
    } catch (e) {
      guardarLocal("gh-token", null);
      if (e instanceof SinPermiso) throw new Error("GitHub no acepta ese token");
      if (e.status === 404) throw new Error(`el token no ve el repo ${REPO}: elegilo en «Repository access»`);
      if (e instanceof TypeError) throw new Error("sin conexión con GitHub");
      throw e;
    }
  }

  return {
    activa,
    tieneToken: () => !!token(),
    entrar,
    salir: () => guardarLocal("gh-token", null),
    api,
    alProgresar: (fn) => { alProgresar = fn; },
    repo: `${DUENO}/${REPO}`,
  };
})();
