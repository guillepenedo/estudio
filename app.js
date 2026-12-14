// Estudio — interfaz web del cerebro. Lee y escribe los mismos .md que Obsidian.
"use strict";

const VAULT = "CEREBRO LITERARIO";
const vista = document.getElementById("vista");
const estado = { paginas: [], indice: new Map(), contenidos: new Map() };

// ——— utilidades ———
const $ = (sel, raiz = document) => raiz.querySelector(sel);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sinTildes = (t) => t.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const enlace = (ruta) => "#/p/" + encodeURIComponent(ruta);

function guardarLocal(clave, valor) { try { localStorage.setItem(clave, valor); } catch (e) { /* sin almacenamiento */ } }
function leerLocal(clave) { try { return localStorage.getItem(clave); } catch (e) { return null; } }

async function api(url, datos) {
  if (Nube.activa) return Nube.api(url, datos); // en el celu: directo contra GitHub (nube.js)
  const opciones = datos ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) } : {};
  const r = await fetch(url, opciones);
  const j = await r.json();
  // un pedido que el servidor no conoce: el servidor quedó corriendo con código viejo
  if (datos && r.status === 404) throw new Error("el estudio quedó desactualizado; cerralo y abrilo de nuevo (lo escrito no se pierde)");
  if (!r.ok) throw new Error(j.error || "error");
  return j;
}

function avisar(texto) {
  const a = $("#aviso");
  a.textContent = texto;
  a.classList.add("visible");
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => a.classList.remove("visible"), 2800);
}

function hace(segundos) {
  const d = Date.now() / 1000 - segundos;
  if (d < 60) return "recién";
  if (d < 3600) return `hace ${Math.floor(d / 60)} min`;
  if (d < 86400) return `hace ${Math.floor(d / 3600)} h`;
  if (d < 172800) return "ayer";
  if (d < 86400 * 14) return `hace ${Math.floor(d / 86400)} días`;
  return new Date(segundos * 1000).toLocaleDateString("es-AR", { day: "numeric", month: "short" });
}

function partir(texto) {
  if (!texto.startsWith("---\n")) return { fm: "", cuerpo: texto };
  const fin = texto.indexOf("\n---", 4);
  return { fm: texto.slice(0, fin + 4), cuerpo: texto.slice(fin + 4).replace(/^\n+/, "") };
}

// la letra de una versión: el bloque ``` debajo de «## Letra»
function letraDe(texto) {
  const m = texto.match(/##\s+Letra\s*\n+```[^\n]*\n([\s\S]*?)\n```/);
  return m ? m[1] : "";
}

function tituloLimpio(p) { return String(p.titulo).replace(/\s*\(título pendiente\)/i, ""); }
function plano(md) { return md.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\*\*|\*/g, ""); }

// ——— índice de páginas ———
async function cargarPaginas() {
  estado.paginas = await api("/api/paginas");
  estado.indice = new Map();
  for (const p of estado.paginas) {
    estado.indice.set(p.ruta.replace(/\.md$/, "").toLowerCase(), p);
    estado.indice.set(p.nombre.toLowerCase(), p);
    const alias = p.fm.aliases;
    for (const a of Array.isArray(alias) ? alias : alias ? [alias] : []) estado.indice.set(a.toLowerCase(), p);
  }
}
const resolver = (nombre) => estado.indice.get(nombre.split("#")[0].trim().replace(/\.md$/, "").toLowerCase());
const en = (carpeta) => estado.paginas.filter((p) => p.carpeta === carpeta || p.carpeta.startsWith(carpeta + "/"));

async function contenido(ruta, fresco = false) {
  if (fresco || !estado.contenidos.has(ruta)) {
    estado.contenidos.set(ruta, (await api("/api/pagina?ruta=" + encodeURIComponent(ruta))).contenido);
  }
  return estado.contenidos.get(ruta);
}

function versionesDe(cancion) {
  // la más nueva primero: por fecha y, el mismo día, por número de versión (v17 antes que v9)
  return en("GUILLE/letras/" + cancion).sort((a, b) => String(b.fm.fecha || "").localeCompare(String(a.fm.fecha || ""))
    || b.nombre.localeCompare(a.nombre, "es", { numeric: true }) || b.mtime - a.mtime);
}

// ——— markdown estilo Obsidian ———
marked.use({
  breaks: true,
  renderer: { code(codigo) { return `<pre class="letra">${esc(codigo)}</pre>`; } },
});

function preparar(md) {
  // los [[enlaces]] e ![[incrustados]] se resuelven fuera de los bloques de código
  return md.split(/(```[\s\S]*?```)/).map((trozo, i) => {
    if (i % 2) return trozo;
    return trozo
      .replace(/!\[\[([^\]]+)\]\]/g, (_, destino) => `<div class="incrustar" data-destino="${esc(destino)}"></div>`)
      .replace(/\[\[([^\]]+)\]\]/g, (_, dentro) => {
        const [destino, texto] = dentro.split("|");
        const p = resolver(destino);
        const visible = esc(texto || destino.split("#")[0].split("/").pop());
        return p
          ? `<a class="wikienlace" href="${enlace(p.ruta)}">${visible}</a>`
          : `<a class="wikienlace roto" href="#/buscar/${encodeURIComponent(destino)}" title="Todavía no existe">${visible}</a>`;
      });
  }).join("");
}

function seccion(cuerpo, titulo) {
  const lineas = cuerpo.split("\n");
  const objetivo = sinTildes(titulo.trim());
  let desde = -1, nivel = 0, enCodigo = false;
  for (let i = 0; i < lineas.length; i++) {
    if (lineas[i].startsWith("```")) enCodigo = !enCodigo;
    const m = !enCodigo && lineas[i].match(/^(#{1,6})\s+(.*)$/);
    if (!m) continue;
    if (desde === -1 && sinTildes(m[2].trim()) === objetivo) { desde = i + 1; nivel = m[1].length; continue; }
    if (desde !== -1 && m[1].length <= nivel) return lineas.slice(desde, i).join("\n");
  }
  return desde === -1 ? cuerpo : lineas.slice(desde).join("\n");
}

async function pintar(md, contenedor, profundidad = 0) {
  contenedor.innerHTML = marked.parse(preparar(md));
  for (const h of contenedor.querySelectorAll("h1, h2, h3")) h.id = "t-" + sinTildes(h.textContent).replace(/[^a-z0-9]+/g, "-");
  for (const caja of contenedor.querySelectorAll(".incrustar")) {
    const destino = caja.dataset.destino;
    const [archivo, titulo] = destino.split("#");
    if (archivo.endsWith(".base")) {
      caja.outerHTML = `<div class="tabla-obsidian">Tabla de Obsidian${titulo ? ` · vista «${esc(titulo)}»` : ""} — se ve en Obsidian; acá la reemplaza la <a href="#/">portada</a>.</div>`;
      continue;
    }
    const p = resolver(archivo);
    if (!p || profundidad > 1) { caja.outerHTML = `<p class="vacio">No encuentro «${esc(destino)}».</p>`; continue; }
    const { cuerpo } = partir(await contenido(p.ruta));
    caja.className = "incrustado prosa";
    caja.innerHTML = `<div class="incrustado-pie">de <a class="wikienlace" href="${enlace(p.ruta)}">${esc(p.titulo)}</a></div><div></div>`;
    await pintar(titulo ? seccion(cuerpo, titulo) : cuerpo, caja.lastElementChild, profundidad + 1);
  }
}

// ——— barra lateral: el árbol de carpetas, como el panel de archivos ———
const ORDEN_RAIZ = ["BANDEJA", "GUILLE", "wiki"]; // arriba de todo; después, el resto por nombre
const ABIERTAS_DE_ENTRADA = ["BANDEJA", "GUILLE", "GUILLE/letras", "wiki", "wiki/mis-canciones"];

function armarArbol() {
  const raiz = { camino: "", carpetas: new Map(), hojas: [] };
  for (const p of estado.paginas) {
    let nodo = raiz;
    for (const parte of p.ruta.split("/").slice(0, -1)) {
      if (!nodo.carpetas.has(parte)) {
        nodo.carpetas.set(parte, { nombre: parte, camino: nodo.camino ? nodo.camino + "/" + parte : parte, carpetas: new Map(), hojas: [] });
      }
      nodo = nodo.carpetas.get(parte);
    }
    nodo.hojas.push(p);
  }
  return raiz;
}

const esLetra = (camino) => camino.startsWith("GUILLE/letras/");
// en la carpeta de una canción, la versión se nombra por lo que cambió (sin repetir el nombre de la canción)
// lo de la bandeja no tiene título: «2026-12-12-1340-hoja-verse-1» se muestra «hoja · verse 1»
function textoBandeja(p) {
  const m = p.nombre.match(/^\d{4}-\d\d-\d\d-\d{4}-([a-z]+)-(.*)$/);
  return m ? `${m[1]} · ${m[2].replace(/-/g, " ")}` : tituloLimpio(p);
}
function textoHoja(p) {
  if (esLetra(p.carpeta)) return tituloLimpio(p).split(" — ").slice(1).join(" — ") || p.nombre;
  if (p.carpeta === "BANDEJA") return textoBandeja(p);
  if (p.carpeta === "GUILLE/descargas" || p.carpeta === "wiki/miradas") {
    // «descarga-2026-12-13-1218-otra-prueba» se muestra «13/12 12:18 · otra prueba»
    const m = p.nombre.match(/^descarga-\d{4}-(\d\d)-(\d\d)-(\d\d)(\d\d)-(.*)$/);
    if (m) return `${m[2]}/${m[1]} ${m[3]}:${m[4]} · ${m[5].replace(/-/g, " ")}`;
  }
  return tituloLimpio(p);
}
// las carpetas de canciones muestran el título de la canción (de su taller o de su última versión)
function nombreCarpeta(c) {
  if (esLetra(c.camino + "/")) {
    const cancion = resolver(c.nombre);
    if (cancion) return tituloLimpio(cancion);
    const ultima = versionesDe(c.camino.slice("GUILLE/letras/".length))[0];
    if (ultima && ultima.titulo.includes(" — ")) return ultima.titulo.split(" — ")[0];
  }
  return c.nombre;
}

function carpetasAbiertas() {
  const guardadas = JSON.parse(leerLocal("carpetas") || "null");
  return new Set(guardadas || ABIERTAS_DE_ENTRADA);
}

function pintarNodo(nodo, nivel, abiertas) {
  const carpetas = [...nodo.carpetas.values()].sort((a, b) => {
    const ia = nivel === 0 ? ORDEN_RAIZ.indexOf(a.nombre) : -1, ib = nivel === 0 ? ORDEN_RAIZ.indexOf(b.nombre) : -1;
    if (ia !== ib) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return nombreCarpeta(a).localeCompare(nombreCarpeta(b), "es");
  });
  const hojas = esLetra(nodo.camino + "/")
    ? versionesDe(nodo.camino.slice("GUILLE/letras/".length)) // la más nueva primero
    : ["GUILLE/descargas", "wiki/miradas"].includes(nodo.camino) ? [...nodo.hojas].sort((a, b) => b.nombre.localeCompare(a.nombre)) // la más nueva primero
    : [...nodo.hojas].sort((a, b) => b.nombre.startsWith("indice-") - a.nombre.startsWith("indice-") // los índices, primero
      || textoHoja(a).localeCompare(textoHoja(b), "es"));
  let html = "";
  for (const c of carpetas) {
    const abierta = abiertas.has(c.camino);
    const pendientes = c.camino === "BANDEJA" ? c.hojas.filter((p) => p.nombre !== "LEEME").length : 0;
    const marca = pendientes ? `<span class="contador">${pendientes}</span>` : "";
    html += `<div class="carpeta${abierta ? " abierta" : ""}" data-camino="${esc(c.camino)}">`
      + `<button class="fila fila-carpeta" type="button" style="--nivel:${nivel}" aria-expanded="${abierta}">`
      + `<span class="chevron" aria-hidden="true"></span><span class="nombre">${esc(nombreCarpeta(c))}</span>${marca}</button>`
      + `<div class="hijos">${pintarNodo(c, nivel + 1, abiertas)}</div></div>`;
  }
  for (const p of hojas) {
    html += `<a class="fila hoja" style="--nivel:${nivel}" data-ruta="${esc(p.ruta)}" href="${enlace(p.ruta)}" title="${esc(p.ruta)}">${esc(textoHoja(p))}</a>`;
  }
  return html;
}

function pintarArbol() {
  const arbol = $("#arbol");
  arbol.innerHTML = pintarNodo(armarArbol(), 0, carpetasAbiertas());
  marcarActiva(estado.activa, false);
}

function guardarAbiertas() {
  const abiertas = [...document.querySelectorAll("#arbol .carpeta.abierta")].map((c) => c.dataset.camino);
  guardarLocal("carpetas", JSON.stringify(abiertas));
}

function alternarCarpeta(carpeta, abrir = !carpeta.classList.contains("abierta")) {
  carpeta.classList.toggle("abierta", abrir);
  carpeta.firstElementChild.setAttribute("aria-expanded", abrir);
}

// marca la página que se está viendo y abre las carpetas que la contienen
function marcarActiva(ruta, mostrar = true) {
  estado.activa = ruta;
  let activa = null;
  for (const a of document.querySelectorAll("#arbol .hoja")) {
    const es = a.dataset.ruta === ruta;
    a.classList.toggle("activa", es);
    if (es) activa = a;
  }
  if (!activa) return;
  let abrio = false;
  for (let c = activa.parentElement.closest(".carpeta"); c; c = c.parentElement.closest(".carpeta")) {
    if (!c.classList.contains("abierta")) { alternarCarpeta(c, true); abrio = true; }
  }
  if (abrio) guardarAbiertas();
  if (mostrar) activa.scrollIntoView({ block: "nearest" });
}

// ——— portada ———
async function versoAlAzar() {
  const versiones = estado.paginas.filter((p) => p.fm.tipo === "version");
  const estrofas = [];
  for (const v of versiones) {
    const letra = letraDe(await contenido(v.ruta));
    for (const e of letra.split(/\n\s*\n/)) {
      const lineas = e.split("\n").map((l) => l.trimEnd()).filter(Boolean);
      if (lineas.length >= 2 && lineas.length <= 4 && !lineas.some((l) => /[\[\]{}()]/.test(l))) estrofas.push({ texto: lineas.join("\n"), v });
    }
  }
  return estrofas.length ? estrofas[Math.floor(Math.random() * estrofas.length)] : null;
}

async function portada() {
  document.title = "Estudio — Cerebro literario";
  $("#miga").textContent = "Portada";
  marcarActiva(null);
  const hoy = new Date();
  const fecha = hoy.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
  const canciones = estado.paginas.filter((p) => p.carpeta === "wiki/mis-canciones")
    .sort((a, b) => (a.fm.estado === "terminada") - (b.fm.estado === "terminada") || b.mtime - a.mtime);
  const bandeja = estado.paginas.filter((p) => p.carpeta === "BANDEJA" && p.nombre !== "LEEME").sort((a, b) => b.mtime - a.mtime);
  const semillas = en("GUILLE/semillas").sort((a, b) => b.mtime - a.mtime);
  const recientes = [...estado.paginas].sort((a, b) => b.mtime - a.mtime).slice(0, 8);
  const ejercicios = en("wiki/ejercicios").filter((p) => !p.nombre.startsWith("indice-")).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const diaDelAnio = Math.floor((hoy - new Date(hoy.getFullYear(), 0, 0)) / 86400000);
  const ejercicio = ejercicios[diaDelAnio % ejercicios.length];
  const maestros = en("wiki/maestros");

  const fila = (p, extra = "") => `<li><a href="${enlace(p.ruta)}"><span><span class="lista-titulo">${esc(tituloLimpio(p))}</span>${extra}</span><span class="cuando">${hace(p.mtime)}</span></a></li>`;

  vista.innerHTML = `
  <div class="portada">
    <section class="heroe">
      <div class="fecha">${esc(fecha)}</div>
      <p class="verso" id="verso">&nbsp;</p>
      <div class="verso-pie"><span id="verso-de"></span><button class="boton-suave" id="otro-verso" type="button">Otro verso ↻</button></div>
    </section>

    <section class="captura">
      <label for="idea">Tirá una idea</label>
      <textarea id="idea" placeholder="Una imagen, una frase que escuchaste, un verso suelto…"></textarea>
      <div class="captura-pie">
        <span>Va a la bandeja, tal cual. Después la reparte <code>/bandeja</code>.</span>
        <span style="display:flex;gap:8px;flex-wrap:wrap"><a class="boton boton-claro" href="#/descarga" style="text-decoration:none">Lo que me pasa</a><a class="boton boton-claro" href="#/escribir" style="text-decoration:none">Hoja en blanco</a><button class="boton" id="guardar-idea" type="button" disabled>A la bandeja</button></span>
      </div>
    </section>

    <section class="seccion">
      <h2 class="seccion-titulo"><span>Mis canciones</span><a href="#/escribir">Empezar una nueva →</a></h2>
      <div class="canciones">${canciones.map((c) => `
        <a class="cancion" href="${enlace(c.ruta)}">
          <h3>${esc(tituloLimpio(c))}</h3>
          <p class="primer-verso" data-cancion="${esc(c.nombre)}"></p>
          ${c.fm.pendiente ? `<div class="pendiente"><b>Falta:</b> ${esc(c.fm.pendiente)}</div>` : ""}
          <div class="meta"><span class="chip chip-${esc(String(c.fm.estado || "borrador").replace(/\s+/g, "-"))}">${esc(c.fm.estado || "borrador")}</span>
          <span>${((n) => n === 1 ? "1 versión" : n + " versiones")(versionesDe(c.nombre).length)} · ${hace(c.mtime)}</span></div>
        </a>`).join("")}</div>
    </section>

    <section class="seccion dos">
      <div>
        <h2 class="seccion-titulo"><span>Para hoy</span></h2>
        ${ejercicio ? `<a class="ejercicio" href="${enlace(ejercicio.ruta)}" id="ejercicio"><div class="rotulo">Ejercicio del día</div><h3>${esc(ejercicio.titulo)}</h3><div id="ejercicio-texto"></div><span class="ir">Abrir el ejercicio →</span></a>` : ""}
      </div>
      <div>
        <h2 class="seccion-titulo"><span>Bandeja ${bandeja.length ? `· ${bandeja.length}` : ""}</span></h2>
        ${bandeja.length ? `<ul class="lista">${bandeja.slice(0, 6).map((p) => fila(p)).join("")}</ul>` : `<p class="vacio">Vacía. Nada esperando.</p>`}
        <h2 class="seccion-titulo" style="margin-top:36px"><span>Semillas</span></h2>
        ${semillas.length ? `<ul class="lista">${semillas.map((p) => fila(p)).join("")}</ul>` : `<p class="vacio">Todavía ninguna.</p>`}
      </div>
    </section>

    <section class="seccion">
      <h2 class="seccion-titulo"><span>Recién tocado</span><a href="${enlace("log.md")}">Ver el log →</a></h2>
      <ul class="lista">${recientes.map((p) => fila(p, `<span class="donde">${esc(p.carpeta || "raíz")}</span>`)).join("")}</ul>
    </section>

    <section class="seccion">
      <h2 class="seccion-titulo"><span>A la altura de</span><a href="${enlace("wiki/sintesis.md")}">La síntesis →</a></h2>
      <div class="maestros">${maestros.map((m) => `<a href="${enlace(m.ruta)}">${esc(m.titulo)}</a>`).join("")}</div>
    </section>
  </div>`;

  const idea = $("#idea"), boton = $("#guardar-idea");
  idea.value = leerLocal("idea") || "";
  boton.disabled = !idea.value.trim();
  idea.addEventListener("input", () => { boton.disabled = !idea.value.trim(); guardarLocal("idea", idea.value); });
  boton.addEventListener("click", async () => {
    const r = await api("/api/bandeja", { texto: idea.value, tipo: "idea" });
    idea.value = ""; guardarLocal("idea", ""); boton.disabled = true;
    avisar("Guardada en " + r.ruta);
    await cargarPaginas(); pintarArbol(); portada();
  });

  const mostrarVerso = async () => {
    const v = await versoAlAzar();
    $("#verso").textContent = v ? v.texto : "Una hoja en blanco también es un comienzo.";
    $("#verso-de").innerHTML = v ? `— tuyo, de <a href="${enlace(v.v.ruta)}">${esc(v.v.titulo)}</a>` : "";
  };
  $("#otro-verso").addEventListener("click", mostrarVerso);
  mostrarVerso();

  for (const p of vista.querySelectorAll(".primer-verso")) {
    // la letra pura más reciente: se saltean las versiones de producción (con indicaciones entre corchetes)
    let letra = "";
    for (const v of versionesDe(p.dataset.cancion)) {
      const t = letraDe(await contenido(v.ruta));
      if (!letra) letra = t;
      if (!t.includes("[")) { letra = t; break; }
    }
    const lineas = letra.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("["));
    p.textContent = lineas.slice(0, 2).join("\n");
  }
  if (ejercicio) {
    const t = await contenido(ejercicio.ruta);
    const objetivo = (t.match(/\*\*Objetivo\*\*:\s*(.+)/) || [])[1];
    const tiempo = (t.match(/\*\*Tiempo\*\*:\s*(.+)/) || [])[1];
    $("#ejercicio-texto").innerHTML = [objetivo, tiempo && "⏱ " + tiempo].filter(Boolean).map((x) => `<p>${esc(plano(x))}</p>`).join("");
  }
}

// ——— lectura ———
async function pagina(ruta) {
  const p = estado.paginas.find((x) => x.ruta === ruta);
  if (!p) { vista.innerHTML = `<div class="resultados"><h1>No existe</h1><p>${esc(ruta)}</p></div>`; return; }
  document.title = tituloLimpio(p) + " — Estudio";
  $("#miga").textContent = tituloLimpio(p);
  marcarActiva(ruta);
  const { cuerpo } = partir(await contenido(ruta, true));
  const esVersion = ruta.startsWith("GUILLE/letras/");
  const esDescarga = ruta.startsWith("GUILLE/descargas/");
  const soloLectura = /^(RAW|\.)/.test(ruta);
  const fm = p.fm;
  const props = ["tipo", "estado", "pendiente", "fecha", "procedencia", "actualizado"].filter((k) => fm[k])
    .map((k) => `<span><b>${k}</b>${esc(fm[k])}</span>`);
  if (fm.cancion) props.unshift(`<span><b>canción</b>${preparar(fm.cancion)}</span>`);
  const obsidian = `obsidian://open?vault=${encodeURIComponent(VAULT)}&file=${encodeURIComponent(ruta.replace(/\.md$/, ""))}`;

  vista.innerHTML = `
  <div class="pagina">
    <article>
      <div class="pagina-cabeza">
        <span>${esc(p.carpeta)}</span>
        <span class="pagina-botones">
          ${esVersion ? `<a class="boton" href="#/version/${encodeURIComponent(ruta)}" style="text-decoration:none">Nueva versión</a>` : ""}
          ${esDescarga ? `<a class="boton" href="#/descarga/${encodeURIComponent(ruta)}" style="text-decoration:none">Seguir escribiendo</a>` : ""}
          ${!esVersion && !esDescarga && !soloLectura ? `<a class="boton boton-claro" href="#/editar/${encodeURIComponent(ruta)}" style="text-decoration:none">Editar</a>` : ""}
          <a class="boton boton-claro" href="${obsidian}" style="text-decoration:none">Obsidian</a>
        </span>
      </div>
      ${props.length ? `<div class="propiedades">${props.join("")}</div>` : ""}
      <div class="prosa" id="prosa"></div>
    </article>
    <aside class="riel" id="riel"></aside>
  </div>`;
  await pintar(cuerpo, $("#prosa"));

  const claves = new Set([p.nombre.toLowerCase(), ruta.replace(/\.md$/, "").toLowerCase()]);
  for (const a of [].concat(fm.aliases || [])) claves.add(String(a).toLowerCase());
  const entrantes = estado.paginas.filter((x) => x.ruta !== ruta && x.enlaces.some((e) => claves.has(e.toLowerCase())));
  const titulos = [...$("#prosa").querySelectorAll(":scope > h2, :scope > h3")];
  const cancion = p.carpeta === "wiki/mis-canciones" ? p.nombre : esVersion ? p.carpeta.split("/").pop() : null;
  const versiones = cancion ? versionesDe(cancion) : [];
  $("#riel").innerHTML = `
    ${versiones.length ? `<h4>Versiones</h4><ul>${versiones.map((v) => `<li><a href="${enlace(v.ruta)}">${esc(v.fm.fecha || "")} · ${esc(tituloLimpio(v).split(" — ").slice(1).join(" — "))}</a></li>`).join("")}</ul>` : ""}
    ${titulos.length ? `<h4>En esta página</h4><ul>${titulos.map((h) => `<li class="nivel-${h.tagName[1]}"><a href="#" data-ir="${h.id}">${esc(h.textContent)}</a></li>`).join("")}</ul>` : ""}
    <h4>Enlaces entrantes · ${entrantes.length}</h4><ul>${entrantes.map((x) => `<li><a href="${enlace(x.ruta)}">${esc(tituloLimpio(x))}</a></li>`).join("") || "<li>Ninguno</li>"}</ul>`;
  for (const a of $("#riel").querySelectorAll("[data-ir]")) {
    a.addEventListener("click", (e) => { e.preventDefault(); document.getElementById(a.dataset.ir).scrollIntoView({ behavior: "smooth" }); });
  }
  window.scrollTo(0, 0);
}

// ——— escritura ———
function atajoGuardar(fn) {
  const manejador = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); fn(); } };
  document.addEventListener("keydown", manejador);
  return () => document.removeEventListener("keydown", manejador);
}
let soltarAtajo = () => {};

// Guardado automático: un segundo después de dejar de tipear, escribe el archivo.
// `guardar` devuelve el texto a mostrar; los guardados van en fila, nunca dos a la vez.
function autoguardado(guardar, estadoEl) {
  let timer = null, sucio = false, enCurso = Promise.resolve();
  const hora = () => new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const ahora = () => {
    clearTimeout(timer);
    if (!sucio) return enCurso;
    sucio = false;
    estadoEl.textContent = "Guardando…";
    enCurso = enCurso.then(guardar)
      .then((msg) => { if (!sucio) estadoEl.textContent = `${msg} · ${hora()}`; })
      .catch((e) => { sucio = true; estadoEl.textContent = "No se pudo guardar: " + e.message; avisar("No se pudo guardar"); });
    return enCurso;
  };
  const cambio = () => {
    sucio = true;
    estadoEl.textContent = "Sin guardar…";
    clearTimeout(timer);
    timer = setTimeout(ahora, Nube.activa ? 3000 : 1000); // en la nube cada guardado es un commit: se espera un poco más
  };
  // si se cierra la ventana con algo sin guardar, se intenta guardar y se pregunta antes de salir
  const alCerrar = (e) => {
    if (!estadoEl.isConnected && !sucio) return window.removeEventListener("beforeunload", alCerrar);
    if (sucio) { ahora(); e.preventDefault(); e.returnValue = ""; }
  };
  window.addEventListener("beforeunload", alCerrar);
  return { cambio, ahora };
}

// La hoja crece con lo escrito y la página sigue al cursor, para que el verso
// que se está escribiendo nunca quede tapado por el pie (que va pegado abajo).
function papelQueCrece(papel) {
  const pie = papel.parentElement.querySelector(".escritorio-pie");
  const ajustar = () => {
    const y = window.scrollY; // achicar a "auto" para medir hace saltar la página
    papel.style.height = "auto";
    papel.style.height = Math.max(papel.scrollHeight, window.innerHeight * 0.6) + "px";
    window.scrollTo(0, y);
  };
  const seguirCursor = () => {
    if (document.activeElement !== papel) return;
    // dónde está el cursor: una copia invisible del texto hasta el cursor
    const cs = getComputedStyle(papel);
    const espejo = document.createElement("div");
    espejo.style.cssText = `position:absolute;top:0;left:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;width:${papel.offsetWidth}px;font:${cs.font};padding:${cs.padding};letter-spacing:${cs.letterSpacing}`;
    espejo.textContent = papel.value.slice(0, papel.selectionEnd);
    const marca = espejo.appendChild(document.createElement("span"));
    marca.textContent = "​";
    document.body.appendChild(espejo);
    const arriba = papel.getBoundingClientRect().top + marca.offsetTop;
    espejo.remove();
    const abajo = arriba + (parseFloat(cs.lineHeight) || 36);
    const tope = (pie ? pie.getBoundingClientRect().top : window.innerHeight) - 8;
    if (abajo > tope) window.scrollBy(0, abajo - tope);
    else if (arriba < 56) window.scrollBy(0, arriba - 56);
  };
  papel.addEventListener("input", () => { ajustar(); seguirCursor(); });
  papel.addEventListener("keyup", (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) seguirCursor(); });
  const alRedimensionar = () => (papel.isConnected ? ajustar() : window.removeEventListener("resize", alRedimensionar));
  window.addEventListener("resize", alRedimensionar);
  ajustar();
}

function hojaEnBlanco() {
  document.title = "Hoja en blanco — Estudio";
  $("#miga").textContent = "Hoja en blanco";
  marcarActiva(null);
  vista.innerHTML = `
  <div class="escritorio">
    <div class="fecha">Hoja en blanco</div>
    <input class="titulo-hoja" id="titulo" placeholder="Título (si ya tiene)">
    <textarea class="papel" id="papel" placeholder="Escribí. Nada de lo que pongas acá se corrige solo."></textarea>
    <div class="escritorio-pie">
      <span id="estado-hoja">Se guarda sola en la bandeja, tal cual, mientras escribís.</span>
      <span class="botones"><button class="boton" id="listo" type="button">Listo</button></span>
    </div>
  </div>`;
  const titulo = $("#titulo"), papel = $("#papel");
  // borrador local por si se cierra la ventana antes de que llegue a guardarse
  titulo.value = leerLocal("hoja-titulo") || "";
  papel.value = leerLocal("hoja") || "";
  let ruta = null; // el archivo de la bandeja, una vez creado
  const texto = () => (titulo.value.trim() ? `# ${titulo.value.trim()}\n\n` : "") + papel.value;
  const guardado = autoguardado(async () => {
    const enviado = texto();
    if (!ruta) {
      if (!enviado.trim()) return "Vacía";
      ruta = (await api("/api/bandeja", { texto: enviado, tipo: "hoja" })).ruta;
      // la dirección pasa a ser la de editar ese archivo: si se recarga, sigue en la misma hoja
      if (location.hash === "#/escribir") history.replaceState(null, "", "#/editar/" + encodeURIComponent(ruta));
      await cargarPaginas(); pintarArbol();
    } else {
      await api("/api/pagina", { ruta, contenido: enviado });
      estado.contenidos.delete(ruta);
    }
    if (texto() === enviado) { guardarLocal("hoja", ""); guardarLocal("hoja-titulo", ""); }
    return "Guardada en " + ruta;
  }, $("#estado-hoja"));
  titulo.addEventListener("input", () => { guardarLocal("hoja-titulo", titulo.value); guardado.cambio(); });
  papel.addEventListener("input", () => { guardarLocal("hoja", papel.value); guardado.cambio(); });
  papelQueCrece(papel);
  papel.focus();
  if (texto().trim()) guardado.cambio(); // quedó un borrador sin guardar de otra vez
  $("#listo").addEventListener("click", async () => {
    await guardado.ahora();
    location.hash = ruta ? enlace(ruta) : "#/";
  });
  soltarAtajo = atajoGuardar(guardado.ahora);
}

// ——— «Lo que me pasa»: la descarga en bruto y, debajo, el borrador ———
const CAMINOS = "wiki/ejercicios/caminos-del-borrador.md";
const bloqueDe = (texto, titulo) => ((texto.match(new RegExp("##\\s+" + titulo + "\\s*\\n+```[^\\n]*\\n([\\s\\S]*?)\\n```")) || [])[1] || "");

async function panelCaminos(contenedor) {
  const p = resolver("caminos-del-borrador");
  if (!p) { contenedor.innerHTML = `<p class="vacio">No encuentro la página de los caminos.</p>`; return; }
  const { cuerpo } = partir(await contenido(p.ruta));
  const partes = cuerpo.split(/^## /m).slice(1).map((s) => {
    const salto = s.indexOf("\n");
    return { titulo: s.slice(0, salto).trim(), md: s.slice(salto + 1) };
  }).filter((s) => !/^ver tambi/i.test(sinTildes(s.titulo)));
  contenedor.innerHTML = `<h4>Caminos del borrador</h4>
    <p class="caminos-guia">Después de descargar, elegí <b>uno</b>. Si no sabés cuál, el que te dé un poco de miedo.</p>
    ${partes.map((s, i) => {
      const sirve = (s.md.match(/\*\*Sirve cuando\*\*\s*(.+)/) || [])[1];
      return `<details class="camino" data-i="${i}"><summary><b>${esc(s.titulo)}</b>${sirve ? `<span>${esc(plano(sirve))}</span>` : ""}</summary><div class="prosa camino-cuerpo"></div></details>`;
    }).join("")}
    <a class="caminos-pagina" href="${enlace(p.ruta)}">Abrir la página entera →</a>`;
  const detalles = [...contenedor.querySelectorAll(".camino")];
  for (const d of detalles) {
    d.addEventListener("toggle", async () => {
      if (!d.open) return;
      for (const otro of detalles) if (otro !== d) otro.open = false; // uno por vez
      const caja = d.querySelector(".camino-cuerpo");
      if (!caja.dataset.listo) { caja.dataset.listo = "1"; await pintar(partes[d.dataset.i].md.replace(/\*\*Sirve cuando\*\*\s*.+\n?/, ""), caja); }
    });
  }
}

async function loQueMePasa(ruta) {
  document.title = "Lo que me pasa — Estudio";
  $("#miga").textContent = "Lo que me pasa";
  marcarActiva(ruta || null);
  const previo = ruta ? await contenido(ruta, true) : null;
  const fecha = previo ? String(estado.paginas.find((x) => x.ruta === ruta)?.fm.fecha || "") : "";
  vista.innerHTML = `
  <div class="descarga">
    <div class="escritorio">
      <div class="fecha">Lo que me pasa${fecha ? " · " + esc(fecha) : ""}</div>
      <p class="ayuda">¿Qué te molesta? ¿Qué no te podés sacar de la cabeza? ¿Con quién estás enganchado? Escribilo en bruto: feo, injusto, exagerado. No es una canción todavía.</p>
      <textarea class="papel" id="papel" placeholder="Descargá. Nadie corrige nada acá."></textarea>
      <div class="borrador-rotulo"><span>Borrador</span><small>Cuando se vacíe, releé todo una vez, elegí un camino y empezá acá.</small></div>
      <textarea class="papel papel-borrador" id="borrador" placeholder="El borrador de la canción."></textarea>
      <div class="escritorio-pie">
        <span id="estado-hoja">Se guarda sola en GUILLE/descargas, tal cual, mientras escribís.</span>
        <span class="botones"><button class="boton" id="listo" type="button">Listo</button></span>
      </div>
    </div>
    <aside class="caminos"><div id="mirada"></div><div id="caminos"></div></aside>
  </div>`;
  const papel = $("#papel"), borrador = $("#borrador");
  if (previo) { papel.value = bloqueDe(previo, "Descarga"); borrador.value = bloqueDe(previo, "Borrador"); }
  else { papel.value = leerLocal("descarga") || ""; borrador.value = leerLocal("descarga-borrador") || ""; }
  const guardado = autoguardado(async () => {
    const enviado = { descarga: papel.value, borrador: borrador.value };
    if (!ruta && !(enviado.descarga + enviado.borrador).trim()) return "Vacía";
    const r = await api("/api/descarga", { ...enviado, ruta });
    if (!ruta) {
      ruta = r.ruta;
      // la dirección pasa a ser la de esta descarga: si se recarga, sigue en la misma
      history.replaceState(null, "", "#/descarga/" + encodeURIComponent(ruta));
      await cargarPaginas(); pintarArbol(); marcarActiva(ruta);
    }
    estado.contenidos.delete(ruta);
    if (papel.value === enviado.descarga && borrador.value === enviado.borrador) { guardarLocal("descarga", ""); guardarLocal("descarga-borrador", ""); }
    return "Guardada en " + ruta;
  }, $("#estado-hoja"));
  const alEscribir = () => {
    if (!ruta) { guardarLocal("descarga", papel.value); guardarLocal("descarga-borrador", borrador.value); }
    guardado.cambio();
  };
  papel.addEventListener("input", alEscribir);
  borrador.addEventListener("input", alEscribir);
  papelQueCrece(papel);
  papelQueCrece(borrador);
  (borrador.value.trim() ? borrador : papel).focus();
  if (!ruta && (papel.value + borrador.value).trim()) guardado.cambio(); // quedó algo sin guardar de otra vez
  $("#listo").addEventListener("click", async () => {
    await guardado.ahora();
    location.hash = ruta ? enlace(ruta) : "#/";
  });
  soltarAtajo = atajoGuardar(guardado.ahora);
  panelMirada($("#mirada"), () => ruta, guardado.ahora);
  await panelCaminos($("#caminos"));
}

// «Una mirada»: Claude Code (en esta compu, solo lectura) lee la hoja entera y guía.
// Es opcional: si no está, avisa y la hoja sigue igual. Lo que dice queda en wiki/miradas/.
async function panelMirada(contenedor, rutaActual, guardarAhora) {
  if (Nube.activa) {
    contenedor.innerHTML = `<section class="mirada"><h4>Una mirada</h4><p class="caminos-guia">Desde el celu no está: Claude lee tu hoja cuando abrís el estudio en la compu. Lo que escribas acá ya queda guardado para eso.</p></section>`;
    return;
  }
  contenedor.innerHTML = `<section class="mirada">
    <h4>Una mirada</h4>
    <p class="caminos-guia">Claude lee todo lo que escribiste y te guía. No toca tu hoja.</p>
    <div class="mirada-botones">
      <button class="boton" type="button" data-pedido="guia">Leé todo y guiame</button>
      <button class="boton boton-claro" type="button" data-pedido="pulso">Pasale el pulso</button>
    </div>
    <div class="mirada-pregunta">
      <textarea id="pregunta" rows="2" placeholder="O preguntale algo…"></textarea>
      <button class="boton boton-claro" type="button" data-pedido="libre">Preguntar</button>
    </div>
    <div class="mirada-estado" id="mirada-estado"></div>
    <div class="prosa mirada-respuesta" id="mirada-respuesta"></div>
    <a class="caminos-pagina" id="mirada-todas" hidden>Ver todas las miradas →</a>
  </section>`;
  const estadoEl = $("#mirada-estado", contenedor), respuesta = $("#mirada-respuesta", contenedor), todas = $("#mirada-todas", contenedor);
  const botones = [...contenedor.querySelectorAll("[data-pedido]")];
  const mostrar = async (md, rutaMiradas) => {
    await pintar(md, respuesta);
    todas.href = enlace(rutaMiradas); todas.hidden = false;
  };
  // la última mirada de esta descarga, si ya hubo
  const nombre = (rutaActual() || "").split("/").pop().replace(/\.md$/, "");
  const previa = nombre && estado.paginas.find((x) => x.ruta === `wiki/miradas/${nombre}.md`);
  if (previa) {
    const { cuerpo } = partir(await contenido(previa.ruta, true));
    const ultima = cuerpo.split(/^## /m).slice(1).pop();
    if (ultima) {
      const salto = ultima.indexOf("\n");
      await mostrar(`**${ultima.slice(0, salto).trim()}**\n\n${ultima.slice(salto + 1).trim()}`, previa.ruta);
    }
  }
  for (const b of botones) {
    b.addEventListener("click", async () => {
      const pedido = b.dataset.pedido, pregunta = $("#pregunta", contenedor).value.trim();
      if (pedido === "libre" && !pregunta) return avisar("Escribí la pregunta");
      await guardarAhora();
      const ruta = rutaActual();
      if (!ruta) return avisar("Escribí algo primero");
      botones.forEach((x) => (x.disabled = true));
      estadoEl.textContent = "Claude está leyendo… (tarda unos segundos)";
      try {
        const r = await api("/api/mirada", { ruta, pedido, pregunta });
        if (r.error) { estadoEl.textContent = r.error; return; }
        estadoEl.textContent = "";
        if (pedido === "libre") $("#pregunta", contenedor).value = "";
        estado.contenidos.delete(r.ruta);
        await mostrar(`**${r.hora} · ${r.rotulo}**\n\n${r.texto}`, r.ruta);
        await cargarPaginas(); pintarArbol(); marcarActiva(ruta);
      } catch (e) {
        estadoEl.textContent = "No se pudo: " + e.message;
      } finally {
        botones.forEach((x) => (x.disabled = false));
      }
    });
  }
}

async function nuevaVersion(ruta) {
  const p = estado.paginas.find((x) => x.ruta === ruta);
  if (!p) return pagina(ruta);
  const letra = letraDe(await contenido(ruta, true));
  document.title = "Nueva versión — Estudio";
  $("#miga").textContent = "Nueva versión de " + tituloLimpio(p).split(" — ")[0];
  vista.innerHTML = `
  <div class="escritorio">
    <div class="fecha">Nueva versión · a partir de «${esc(tituloLimpio(p).split(" — ").slice(1).join(" — ") || p.nombre)}»</div>
    <h1 class="titulo-hoja" style="margin-bottom:14px">${esc(tituloLimpio(p).split(" — ")[0])}</h1>
    <p class="ayuda">La versión anterior no se toca: esto se guarda como un archivo nuevo en GUILLE/letras, con la fecha de hoy.</p>
    <textarea class="papel" id="papel"></textarea>
    <div class="escritorio-pie">
      <input class="etiqueta-version" id="etiqueta" placeholder="Qué cambió (ej.: estribillo nuevo)">
      <span class="botones"><a class="boton boton-claro" href="${enlace(ruta)}" style="text-decoration:none">Cancelar</a><button class="boton" id="guardar" type="button">Guardar versión</button></span>
    </div>
  </div>`;
  const papel = $("#papel");
  papel.value = letra;
  papelQueCrece(papel);
  papel.focus();
  const guardar = async () => {
    if (papel.value === letra) return avisar("No hay cambios");
    const r = await api("/api/version", { base: ruta, letra: papel.value, etiqueta: $("#etiqueta").value });
    avisar("Versión guardada");
    await cargarPaginas(); pintarArbol();
    location.hash = enlace(r.ruta);
  };
  $("#guardar").addEventListener("click", guardar);
  soltarAtajo = atajoGuardar(guardar);
}

async function editar(ruta) {
  const p = estado.paginas.find((x) => x.ruta === ruta);
  if (!p) return pagina(ruta);
  if (ruta.startsWith("GUILLE/descargas/")) return loQueMePasa(ruta);
  const original = await contenido(ruta, true);
  // lo de la bandeja es escritura de Guille, sin frontmatter: se edita en la hoja, no en el editor de código
  const escritura = p.carpeta === "BANDEJA";
  document.title = "Editar — Estudio";
  $("#miga").textContent = "Editando " + tituloLimpio(p);
  vista.innerHTML = `
  <div class="escritorio">
    <div class="fecha">Editando · ${esc(ruta)}</div>
    <h1 class="titulo-hoja" style="margin-bottom:14px">${esc(tituloLimpio(p))}</h1>
    ${escritura
      ? `<textarea class="papel" id="papel"></textarea>`
      : `<textarea class="codigo" id="papel" spellcheck="false"></textarea>`}
    <div class="escritorio-pie">
      <span id="estado-edicion">${escritura ? "Tal cual lo escribiste. Se guarda solo." : "Markdown, igual que en Obsidian. Se guarda solo."}</span>
      <span class="botones"><button class="boton" id="listo" type="button">Listo</button></span>
    </div>
  </div>`;
  const papel = $("#papel");
  papel.value = original;
  papelQueCrece(papel);
  papel.setSelectionRange(0, 0);
  papel.focus({ preventScroll: true });
  const guardado = autoguardado(async () => {
    await api("/api/pagina", { ruta, contenido: papel.value });
    estado.contenidos.delete(ruta);
    return "Guardado";
  }, $("#estado-edicion"));
  papel.addEventListener("input", guardado.cambio);
  $("#listo").addEventListener("click", async () => {
    await guardado.ahora();
    await cargarPaginas(); pintarArbol();
    location.hash = enlace(ruta);
  });
  soltarAtajo = atajoGuardar(guardado.ahora);
}

// ——— búsqueda ———
async function buscar(q) {
  document.title = "Buscar — Estudio";
  $("#miga").textContent = "Buscar: " + q;
  marcarActiva(null);
  $("#buscar").value = q;
  const resultados = await api("/api/buscar?q=" + encodeURIComponent(q));
  vista.innerHTML = `
  <div class="resultados">
    <h1>«${esc(q)}»</h1>
    ${resultados.map((r) => `<a class="resultado" href="${enlace(r.ruta)}"><b>${esc(r.titulo)}</b><span>…${esc(r.fragmento)}…</span><br><small>${esc(r.ruta)}</small></a>`).join("") || `<p class="vacio">Nada con eso. Quizás sea una semilla: <a href="#/escribir">escribila</a>.</p>`}
  </div>`;
}

// ——— navegación ———
async function navegar() {
  soltarAtajo(); soltarAtajo = () => {};
  $(".app").classList.remove("menu-abierto");
  const h = decodeURIComponent(location.hash.slice(1) || "/");
  try {
    if (h.startsWith("/p/")) return await pagina(h.slice(3));
    if (h.startsWith("/version/")) return await nuevaVersion(h.slice(9));
    if (h.startsWith("/editar/")) return await editar(h.slice(8));
    if (h.startsWith("/buscar/")) return await buscar(h.slice(8));
    if (h === "/escribir") return hojaEnBlanco();
    if (h === "/descarga") return await loQueMePasa(null);
    if (h.startsWith("/descarga/")) return await loQueMePasa(h.slice(10));
    window.scrollTo(0, 0);
    return await portada();
  } catch (e) {
    avisar("Algo falló: " + e.message);
  }
}

function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  $("#tema").textContent = tema === "noche" ? "Modo día" : "Modo noche";
}

async function arrancar() {
  aplicarTema(leerLocal("tema") || (matchMedia("(prefers-color-scheme: dark)").matches ? "noche" : "dia"));
  $("#tema").addEventListener("click", () => {
    const nuevo = document.documentElement.dataset.tema === "noche" ? "dia" : "noche";
    aplicarTema(nuevo); guardarLocal("tema", nuevo);
  });
  $("#arbol").addEventListener("click", (e) => {
    const fila = e.target.closest(".fila-carpeta");
    if (!fila) return;
    alternarCarpeta(fila.parentElement);
    guardarAbiertas();
  });
  $("#menu").addEventListener("click", () => $(".app").classList.add("menu-abierto"));
  // ← vuelve a lo anterior; si no hay nada antes (recién abierto), va a la portada
  $("#volver").addEventListener("click", () => (history.length > 1 ? history.back() : (location.hash = "#/")));
  $("#velo").addEventListener("click", () => $(".app").classList.remove("menu-abierto"));
  $("#buscador").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#buscar").value.trim();
    if (q) location.hash = "#/buscar/" + encodeURIComponent(q);
  });
  if (Nube.activa) {
    if (!Nube.tieneToken()) await pantallaDeEntrada();
    const salir = document.createElement("button");
    salir.className = "tema"; salir.type = "button"; salir.textContent = "Desconectar GitHub";
    salir.addEventListener("click", () => { Nube.salir(); location.reload(); });
    $("#tema").after(salir);
    $("#miga").textContent = "Abriendo…";
    vista.innerHTML = `<div class="escritorio"><div class="fecha">Bajando el cerebro de GitHub…</div><p class="ayuda" id="progreso">La primera vez tarda un poco; después solo baja lo que cambió.</p></div>`;
    Nube.alProgresar((n, total) => { const p = $("#progreso"); if (p) p.textContent = `${n} de ${total} páginas`; });
  }
  try {
    await cargarPaginas();
  } catch (e) {
    vista.innerHTML = `<div class="escritorio"><div class="fecha">No pude abrir el cerebro</div><p class="ayuda">${esc(e.message)}</p><button class="boton" type="button" onclick="location.reload()">Probar de nuevo</button></div>`;
    return;
  }
  pintarArbol();
  window.addEventListener("hashchange", navegar);
  navegar();
}

// En el celu, la primera vez: el token de GitHub con permiso sobre el repo del cerebro.
// Queda guardado solo en este teléfono.
function pantallaDeEntrada() {
  document.title = "Entrar — Estudio";
  $("#miga").textContent = "Entrar";
  vista.innerHTML = `
  <div class="escritorio">
    <div class="fecha">Estudio en el celu</div>
    <h1 class="titulo-hoja" style="margin-bottom:14px">Conectar con GitHub</h1>
    <p class="ayuda">Lo que escribas acá se guarda directo en <b>${esc(Nube.repo)}</b>. Hace falta un token de GitHub, una sola vez:</p>
    <ol class="ayuda pasos-token">
      <li>Abrí <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a>.</li>
      <li>Nombre: «estudio celu». Vencimiento: el que quieras (cuando venza, se pide de nuevo acá).</li>
      <li>En <b>Repository access</b>: «Only select repositories» → <b>cerebro-literario</b>.</li>
      <li>En <b>Permissions → Repository permissions → Contents</b>: «Read and write».</li>
      <li>«Generate token», copialo y pegalo abajo.</li>
    </ol>
    <form id="entrar">
      <input class="titulo-hoja" id="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…" style="font-size:16px;border-bottom:1px solid var(--linea);padding-bottom:6px">
      <div class="escritorio-pie" style="position:static">
        <span id="estado-entrar">Queda guardado solo en este teléfono.</span>
        <span class="botones"><button class="boton" type="submit">Entrar</button></span>
      </div>
    </form>
  </div>`;
  return new Promise((listo) => {
    $("#entrar").addEventListener("submit", async (e) => {
      e.preventDefault();
      const valor = $("#token").value.trim();
      if (!valor) return;
      $("#estado-entrar").textContent = "Probando…";
      try { await Nube.entrar(valor); listo(); }
      catch (err) { $("#estado-entrar").textContent = "No: " + err.message; }
    });
  });
}

arrancar();
