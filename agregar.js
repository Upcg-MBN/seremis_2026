// Agregaciones puras del panel de SEREMIs: sin DOM, para poder probarlas con
// `node prueba.js`. Aquí va la lógica que se equivoca en silencio —los días de
// respuesta, las variaciones contra el periodo anterior, el top de trámites y
// las reglas del semáforo—; el dibujo queda en index.html.
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- umbrales
  // El documento pide «alerta temprana» pero no fija los cortes. Estos son la
  // regla declarada del panel, no un criterio a ojo: están en el glosario y se
  // cambian en un solo lugar. Cualquier cambio hay que acordarlo con Gabinete.
  var REGLAS = {
    // §2.1 CDC: los mismos cortes que usa el panel de DIPLAP para colorear el
    // cumplimiento, para que una SEREMI no salga verde allá y ámbar aquí.
    cdcAlerta: 0.90,        // cumplimiento global bajo 90 %, alerta; y el
                            // corte bajo el cual se listan sus indicadores
    cdcCritico: 0.75,       // bajo 75 %, crítico
    // §2.2 oficios: el documento NO define plazo de respuesta. Esto no mide
    // cumplimiento: marca oficios que llevan demasiado tiempo sin contestar.
    oficioViejo: 30,        // días sin respuesta que encienden la alerta
    oficioCritico: 60,
    // §2.3 y §2.4: comparación de cada SEREMI consigo misma, nunca entre ellas.
    // Trimestral (catastro): la serie es suave, una caída chica ya es señal.
    caida: -0.02,
    caidaFuerte: -0.10,
    // Gestión de Bienes: finalizados del año a la fecha contra el mismo tramo
    // del año anterior (no mes contra mes: con datos reales el conteo mensual
    // por trámite es demasiado ruidoso, casi toda SEREMI salía en alerta).
    // Ahora sí son datos reales (Panel-Autoridades); provisional igual,
    // porque el umbral en sí no lo fija el documento y hay que acordarlo.
    caidaMes: -0.10,
    caidaMesFuerte: -0.25,
    // §2.5: reporte quincenal.
    quincenasSinReportar: 1
  };

  var ESTADOS = ['bueno', 'alerta', 'critico'];
  function peor(a, b) {
    return ESTADOS.indexOf(a) >= ESTADOS.indexOf(b) ? a : b;
  }

  // ------------------------------------------------------------------ fechas
  // Las fechas vienen como 'AAAA-MM-DD'. Se restan como días UTC para que el
  // huso no corra un día: con Date local, un 01-01 puede dar 31-12.
  function dia(iso) {
    return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
  }

  function mediana(v) {
    if (!v.length) return null;
    var s = v.slice().sort(function (a, b) { return a - b; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Variación relativa contra el periodo anterior. Devuelve null si no hay
  // periodo anterior o si la base es cero: un 0 → 5 no es «+500 %», es nuevo.
  function variacion(actual, anterior) {
    if (anterior === null || anterior === undefined || !anterior) return null;
    return (actual - anterior) / anterior;
  }

  // ----------------------------------------------------------------- §2.1 CDC
  // Misma fórmula que el panel de DIPLAP: el cumplimiento global es la suma de
  // las contribuciones ponderadas al cumplimiento dividida por la suma de las
  // contribuciones ponderadas a la meta. Con r null suma todas las SEREMIs.
  // La meta viaja en cada fila: hay metas compartidas y diferenciadas.
  function cdc(D, r) {
    var todas = r === null || r === undefined;
    var serie = D.cdc.meses.map(function (_, k) {
      var a = 0, m = 0;
      D.cdc.sumas.forEach(function (s, i) {
        if (todas || i === r) { a += s[k][0]; m += s[k][1]; }
      });
      return m ? a / m : null;
    });
    var indicadores = D.cdc.filas.filter(function (f) { return todas || f.r === r; })
      .map(function (f) {
        return { r: f.r, indicador: D.cdc.indicadores[f.i], pond: f.pond, meta: f.meta,
                 metaAnual: f.metaAnual, avance: f.avance, cumpl: f.cumpl, num: f.num, den: f.den, causa: f.causa };
      });
    return {
      global: serie[serie.length - 1], serie: serie, indicadores: indicadores,
      bajo: indicadores.filter(function (f) { return f.cumpl !== null && f.cumpl < REGLAS.cdcAlerta; })
    };
  }

  function estadoCumpl(v) {
    return v < REGLAS.cdcCritico ? 'critico' : v < REGLAS.cdcAlerta ? 'alerta' : 'bueno';
  }
  function estadoCdc(c) {
    return c.global === null ? 'bueno' : estadoCumpl(c.global);
  }

  // ------------------------------------------------------------- §2.2 oficios
  // Sin plazo estándar: se mide el patrón de demora de cada SEREMI. Los días de
  // los pendientes se cuentan hasta `hoy`, no se descartan: dejar fuera lo no
  // respondido es justamente lo que esconde a la SEREMI que no contesta.
  function oficios(D, r) {
    var hoy = dia(D.hoy), dias = [], pend = [];
    D.oficios.items.forEach(function (o) {
      if (r !== null && r !== undefined && o.r !== r) return;
      if (o.respuesta) {
        dias.push(dia(o.respuesta) - dia(o.envio));
      } else {
        pend.push({ folio: o.folio, r: o.r, materia: o.materia, envio: o.envio,
                    espera: hoy - dia(o.envio) });
      }
    });
    pend.sort(function (a, b) { return b.espera - a.espera; });
    return {
      total: dias.length + pend.length,
      respondidos: dias.length,
      pendientes: pend,
      viejos: pend.filter(function (o) { return o.espera >= REGLAS.oficioViejo; }).length,
      dias: dias,
      mediana: mediana(dias),
      esperaMaxima: pend.length ? pend[0].espera : 0,
      tasa: dias.length + pend.length ? dias.length / (dias.length + pend.length) : null
    };
  }

  function estadoOficios(o) {
    if (o.esperaMaxima >= REGLAS.oficioCritico) return 'critico';
    if (o.viejos > 0) return 'alerta';
    return 'bueno';
  }

  // Desde el 23-11-2026 (fuente Sistema de Firma) el bloque trae la lista de
  // oficios seguidos (`D.oficios.oficios`). Con pocos oficios por SEREMI la
  // mediana sola es un dato disfrazado de patrón: la página muestra cada
  // oficio (matriz), cada respuesta (puntos) y el ritmo de llegada.
  function alertaEspera(dias) {
    return dias >= REGLAS.oficioCritico ? 'critico' : dias >= REGLAS.oficioViejo ? 'alerta' : null;
  }

  function listaOficios(D) {
    return (D.oficios.oficios || []).slice().sort(function (a, b) {
      return a.envio < b.envio ? 1 : a.envio > b.envio ? -1 : (a.folio < b.folio ? 1 : -1);
    });
  }

  function oficiosMatriz(D) {
    var hoy = dia(D.hoy), lista = listaOficios(D), idx = {};
    D.oficios.items.forEach(function (i) { idx[i.folio + '|' + i.r] = i; });
    return {
      oficios: lista.map(function (o) { return { folio: o.folio, materia: o.materia, envio: o.envio }; }),
      filas: D.regiones.map(function (_, r) {
        return { r: r, celdas: lista.map(function (o) {
          var i = idx[o.folio + '|' + r];
          if (!i) return null;
          if (i.respuesta) {
            return { estado: 'resp', dias: dia(i.respuesta) - dia(i.envio), alerta: null,
                     nroResp: i.nroResp || null, via: i.via || null, respuesta: i.respuesta };
          }
          var d = hoy - dia(i.envio);
          return { estado: 'pend', dias: d, alerta: alertaEspera(d), nroResp: null, via: null, respuesta: null };
        }) };
      })
    };
  }

  function oficiosPuntos(D) {
    var hoy = dia(D.hoy);
    return D.regiones.map(function (_, r) {
      var resp = [], pend = [];
      D.oficios.items.forEach(function (i) {
        if (i.r !== r) return;
        if (i.respuesta) resp.push(dia(i.respuesta) - dia(i.envio));
        else pend.push(hoy - dia(i.envio));
      });
      return { r: r, resp: resp, pend: pend, mediana: resp.length >= 3 ? mediana(resp) : null };
    });
  }

  // % acumulado de las SEREMIs destinatarias que ya respondió, por días desde
  // el envío: un escalón por cada día con respuestas, partiendo en (0, 0).
  function oficiosRitmo(D) {
    return listaOficios(D).map(function (o) {
      var dias = D.oficios.items.filter(function (i) { return i.folio === o.folio && i.respuesta; })
        .map(function (i) { return dia(i.respuesta) - dia(i.envio); })
        .sort(function (a, b) { return a - b; });
      var n = o.destinos.length, pasos = [[0, 0]];
      dias.forEach(function (d, k) {
        var pct = (k + 1) / n, ult = pasos[pasos.length - 1];
        if (ult[0] === d) ult[1] = pct; else pasos.push([d, pct]);
      });
      return { folio: o.folio, envio: o.envio, destinos: n, pasos: pasos };
    });
  }

  // ------------------------------------------------------------ §2.3 catastro
  // «El análisis se orienta a medir el progreso respecto al período anterior,
  // no a establecer comparaciones entre SEREMIs» (documento §2.3). Por eso esto
  // devuelve variación propia y nunca un ranking.
  function catastro(D, r) {
    var serie = D.catastro.valores[r], u = serie.length - 1;
    return D.catastro.indicadores.map(function (ind, k) {
      var actual = serie[u][k];
      var anterior = u > 0 ? serie[u - 1][k] : null;
      return {
        indicador: ind.nombre, unidad: ind.unidad, compara: ind.compara,
        actual: actual, anterior: anterior,
        variacion: variacion(actual, anterior),
        serie: serie.map(function (t) { return t[k]; })
      };
    });
  }

  // Superficie fiscal de la SEREMI sobre la del país, en el último trimestre.
  // Es composición, no ranking: con todas las SEREMIs da 1.
  function participacion(D, r) {
    var u = D.catastro.trimestres.length - 1;
    var k = D.catastro.indicadores.map(function (i) { return i.unidad; }).indexOf('ha');
    if (k < 0) return null;
    var total = D.catastro.valores.reduce(function (a, s) { return a + s[u][k]; }, 0);
    if (!total) return null;
    return r === null || r === undefined ? 1 : D.catastro.valores[r][u][k] / total;
  }

  function estadoCatastro(filas) {
    return filas.reduce(function (e, f) {
      if (!f.compara || f.variacion === null) return e;
      return peor(e, f.variacion < REGLAS.caidaFuerte ? 'critico'
                   : f.variacion < REGLAS.caida ? 'alerta' : 'bueno');
    }, 'bueno');
  }

  // ------------------------------------------------------ §2.4a gestión Bienes
  // Cubo real de Panel-Autoridades: [mes, región, trámite, ingresados,
  // finalizados, bajas], con la semántica de su propio agregar.js:
  //   Ingresados y Finalizados son FLUJO del periodo: se suman.
  //   Stock (mochila) es SALDO: ingresados menos bajas acumulado desde el
  //   inicio de la serie (1998), nunca solo del año en curso — si se
  //   recortara al año, el stock no cuadraría con nada.
  // Sin f.desde/f.hasta es el año a la fecha de D.gestion.mes_parcial (lo que
  // usa el semáforo), así que esto no hay que tocarlo cuando extraer.py traiga
  // un mes nuevo; la página pasa el mes o tramo elegido. f = { region:
  // '13'|null, tramites: [nombre,...]|null, desde, hasta: 'AAAA-MM' }:
  // tramites admite varios, null o vacío = todos. porRegion respeta solo el filtro de trámites (para que
  // el gráfico muestre las 16 con la elegida resaltada, como el resto del
  // panel); porTramite respeta solo el de región.
  function bienes(D, f) {
    var g = D.gestion, ms = g.meses, cubo = g.cubo;
    var nM = ms.length, nR = D.regiones.length, nT = g.tramites.length;
    // f.desde / f.hasta ('AAAA-MM', opcionales): tramo elegido en la página.
    // Sin ellos, año a la fecha (lo que usa el semáforo). El anterior es
    // siempre el mismo tramo corrido 12 meses.
    function menos12(k) { return (+k.slice(0, 4) - 1) + k.slice(4); }
    var hastaK = f.hasta || g.mes_parcial, desdeK = f.desde || hastaK.slice(0, 4) + '-01';
    var anioActual = hastaK.slice(0, 4), anioAnterior = String(+anioActual - 1);
    var hastaActual = ms.indexOf(hastaK), desdeActual = ms.indexOf(desdeK);
    var hastaAnterior = ms.indexOf(menos12(hastaK)), desdeAnterior = ms.indexOf(menos12(desdeK));

    // Rezago: casos que ya estaban en trámite al 31-12-2025 y que al corte
    // siguen sin resolver. El cubo no trae el caso a caso, así que no hay
    // cómo saber si una baja de 2026 cerró un caso viejo o uno nuevo del
    // mismo año: se asume que las bajas cierran primero lo más antiguo
    // (FIFO), que es la lectura habitual de un «rezago» sin seguimiento por
    // expediente. Es una cota: el stock de diciembre de 2025 menos todas las
    // bajas desde enero de 2026, nunca bajo cero. 2025-12 es una fecha fija
    // (no «el año anterior»): es el corte con que arrancó el seguimiento 2026.
    var idxBase = ms.indexOf('2025-12');
    var bajasPost = 0;

    var fr = f.region == null ? -1 : D.regiones.map(function (x) { return x.codigo; }).indexOf(f.region);
    var ft = null;
    if (f.tramites && f.tramites.length) {
      ft = {};
      f.tramites.forEach(function (nombre) {
        var j = g.tramites.map(function (x) { return x.nombre; }).indexOf(nombre);
        if (j >= 0) ft[j] = true;
      });
    }

    var netoTotal = new Float64Array(nM), netoPorTramite = [], netoPorRegion = [];
    for (var t = 0; t < nT; t++) netoPorTramite.push(new Float64Array(nM));
    for (var r = 0; r < nR; r++) netoPorRegion.push(new Float64Array(nM));
    var ingA = 0, finA = 0, ingP = 0, finP = 0;
    var tIngA = new Float64Array(nT), tFinA = new Float64Array(nT);
    var tIngP = new Float64Array(nT), tFinP = new Float64Array(nT);
    var rIngA = new Float64Array(nR), rFinA = new Float64Array(nR);
    var rIngP = new Float64Array(nR), rFinP = new Float64Array(nR);
    var tBajasPost = new Float64Array(nT);   // bajas posteriores a idxBase, por trámite (respeta solo región)

    for (var i = 0; i < cubo.length; i += 6) {
      var m = cubo[i], reg = cubo[i + 1], tr = cubo[i + 2];
      var ing = cubo[i + 3], fin = cubo[i + 4], baja = cubo[i + 5], n = ing - baja;
      var okT = !ft || ft[tr] === true, okR = fr === -1 || reg === fr;
      if (okT) netoPorRegion[reg][m] += n;
      if (okR) netoPorTramite[tr][m] += n;
      if (okT && okR) netoTotal[m] += n;

      var enActual = m >= desdeActual && m <= hastaActual;
      var enAnterior = hastaAnterior >= 0 && m >= desdeAnterior && m <= hastaAnterior;
      if (okT && okR && enActual) { ingA += ing; finA += fin; }
      if (okT && okR && enAnterior) { ingP += ing; finP += fin; }
      if (okR && enActual) { tIngA[tr] += ing; tFinA[tr] += fin; }
      if (okR && enAnterior) { tIngP[tr] += ing; tFinP[tr] += fin; }
      if (okT && enActual) { rIngA[reg] += ing; rFinA[reg] += fin; }
      if (okT && enAnterior) { rIngP[reg] += ing; rFinP[reg] += fin; }
      if (idxBase >= 0 && m > idxBase && m <= hastaActual) {
        if (okT && okR) bajasPost += baja;
        if (okR) tBajasPost[tr] += baja;
      }
    }

    function acumHasta(serie, hasta) {
      var s = 0;
      for (var k = 0; k <= hasta; k++) s += serie[k];
      return s;
    }
    function medida(actual, anterior) {
      return { actual: actual, anterior: anterior, variacion: variacion(actual, anterior) };
    }

    // Un corte en 2025 o antes no tiene rezago: se mide desde el 31-12-2025.
    if (hastaActual <= idxBase) idxBase = -1;
    var stockBase = idxBase >= 0 ? acumHasta(netoTotal, idxBase) : null;
    var rezago = stockBase === null ? null : Math.max(0, stockBase - bajasPost);

    return {
      anioActual: anioActual, anioAnterior: anioAnterior,
      desde: desdeK, desdeAnterior: desdeAnterior >= 0 ? ms[desdeAnterior] : null,
      corte: hastaK, corteAnterior: hastaAnterior >= 0 ? ms[hastaAnterior] : null,
      kpi: {
        ing: medida(ingA, ingP), fin: medida(finA, finP),
        moc: medida(acumHasta(netoTotal, hastaActual), hastaAnterior >= 0 ? acumHasta(netoTotal, hastaAnterior) : null),
        rezago: { actual: rezago, base: stockBase }
      },
      porTramite: g.tramites.map(function (x, j) {
        var baseT = idxBase >= 0 ? acumHasta(netoPorTramite[j], idxBase) : null;
        return {
          nombre: x.nombre, ing: medida(tIngA[j], tIngP[j]), fin: medida(tFinA[j], tFinP[j]),
          moc: medida(acumHasta(netoPorTramite[j], hastaActual),
                      hastaAnterior >= 0 ? acumHasta(netoPorTramite[j], hastaAnterior) : null),
          rezago: { actual: baseT === null ? null : Math.max(0, baseT - tBajasPost[j]), base: baseT }
        };
      }).filter(function (x, j) { return !ft || ft[j]; }),
      porRegion: D.regiones.map(function (x, j) {
        return {
          codigo: x.codigo, nombre: x.nombre, ing: medida(rIngA[j], rIngP[j]), fin: medida(rFinA[j], rFinP[j]),
          moc: medida(acumHasta(netoPorRegion[j], hastaActual),
                      hastaAnterior >= 0 ? acumHasta(netoPorRegion[j], hastaAnterior) : null)
        };
      })
    };
  }

  // Estado de la SEREMI: finalizados del año a la fecha contra el mismo tramo
  // del año anterior, con todos los trámites de D.gestion.tramites siempre
  // completos (el filtro de trámites de la página es solo para mirar, no
  // cambia el semáforo). Se usa
  // finalizados y no el stock porque un stock que sube es ambiguo (puede ser
  // más ingreso, que es bueno) mientras que menos finalizados que el año
  // pasado es una señal más directa de que se está gestionando menos.
  function estadoGestion(x) {
    var v = x.kpi.fin.variacion;
    if (v === null) return 'bueno';
    return v < REGLAS.caidaMesFuerte ? 'critico' : v < REGLAS.caidaMes ? 'alerta' : 'bueno';
  }

  // ------------------------------------------------- presupuesto por SEREMI
  // Página 7 del Panel Presupuestario: todo el gasto regional (ST21
  // comisiones, ST22, ST24, ST29), no solo el CDC. Corte único, sin serie ni
  // semáforo: la fuente publica solo el corte vigente. `vista`: 'con_suministros' |
  // 'sin_suministros'. Saldo y ejecución se calculan de las sumas, como en la
  // fuente: la ejecución de un total no es el promedio de las ejecuciones.
  function presupuestoSeremi(D, r, vista) {
    var todas = r === null || r === undefined;
    var filas = D.presupuestoSeremi.vistas[vista].filter(function (f) { return todas || f.r === r; });
    var budget = filas.reduce(function (a, f) { return a + f.budget; }, 0);
    var dev = filas.reduce(function (a, f) { return a + f.dev; }, 0);
    // Distribución por subtítulo, en el orden fijo del catálogo (21, 22, 24,
    // 29), no por tamaño: el color del donut sigue al subtítulo.
    var porSubtitulo = D.presupuestoSeremi.subtitulos.map(function (s, k) {
      var b = 0, d = 0;
      filas.forEach(function (f) { b += f.sub[k][0]; d += f.sub[k][1]; });
      return { codigo: s.codigo, nombre: s.nombre, budget: b, dev: d,
               pct: b ? d / b : null, share: budget ? b / budget : null };
    });
    return { budget: budget, dev: dev, saldo: budget - dev, pct: budget ? dev / budget : null,
             filas: filas, porSubtitulo: porSubtitulo };
  }

  // Las 16 SEREMIs para el gráfico de barras: todos los subtítulos (k null)
  // o uno solo (k = índice en D.presupuestoSeremi.subtitulos), en el orden
  // pedido, con las mismas opciones que la fuente: 'territorial' (norte a
  // sur), 'dev' (mayor devengado) o 'pct' (mayor ejecución). Empate: norte a
  // sur. Una SEREMI sin presupuesto en ese subtítulo no tiene ejecución
  // (null, no 0 %) y va al final al ordenar por ejecución.
  function presupuestoRegiones(D, vista, k, orden) {
    var filas = D.presupuestoSeremi.vistas[vista].map(function (f) {
      var b = k === null || k === undefined ? f.budget : f.sub[k][0];
      var d = k === null || k === undefined ? f.dev : f.sub[k][1];
      return { r: f.r, budget: b, dev: d, saldo: b - d, pct: b ? d / b : null };
    });
    if (orden === 'dev' || orden === 'pct') {
      var clave = function (f) { return f[orden] === null ? -Infinity : f[orden]; };
      filas.sort(function (a, b) { return clave(b) - clave(a) || a.r - b.r; });
    }
    return filas;
  }

  // --------------------------------------------------------- gestión de Convenios
  // Aparte de las cinco dimensiones del documento, igual que Presupuesto: no
  // hay serie mensual, es una foto del estado de los convenios a la fecha de
  // la planilla. Dos filtros propios de la página, región (f.region, mismo
  // código que usa el resto del panel) y materia (f.materias, lista de
  // nombres, mismo patrón que f.tramites en Gestión de Bienes): ambos se
  // aplican a las dos hojas por igual. «Convenios vigentes» y su monto salen
  // solo de «Convenios FT» con Estado = Vigente; «Convenios en trámite» es el
  // total de filas de la hoja «En trámite» tras el filtro.
  function convenios(D, f) {
    var c = D.convenios;
    var fr = f.region == null ? -1 : D.regiones.map(function (x) { return x.codigo; }).indexOf(f.region);
    var fm = null;
    if (f.materias && f.materias.length) {
      fm = {};
      f.materias.forEach(function (nombre) {
        var j = c.materias.indexOf(nombre);
        if (j >= 0) fm[j] = true;
      });
    }
    function pasa(fila) {
      return (fr === -1 || fila.r === fr) && (!fm || fm[fila.materia] === true);
    }
    // F.tipos filtra por «Tipo Otorgante». Solo existe
    // en «Convenios FT»: la hoja «En trámite» no trae ese campo.
    function pasaTipo(x) { return !f.tipos || !f.tipos.length || f.tipos.indexOf(x.tipoOtorgante) >= 0; }
    var ft = c.ft.filter(function (x) { return pasa(x) && pasaTipo(x); });
    var tramite = c.tramite.filter(pasa);
    var ftVigentes = ft.filter(function (x) { return x.vigente; });
    var montoVigentes = ftVigentes.reduce(function (a, x) { return a + (x.monto || 0); }, 0);
    // Columna ESTADO de «En trámite» (noviembre 2026): cuántos hay en cada
    // punto del proceso, en el orden en que aparecen en la planilla.
    var porEstado = [];
    tramite.forEach(function (x) {
      var e = x.estado || 'Sin estado';
      var hit = porEstado.filter(function (p) { return p.estado === e; })[0];
      if (hit) hit.n++; else porEstado.push({ estado: e, n: 1 });
    });
    // Desgloses para los gráficos de la página.
    // tipos: orden alfabético fijo, para que el color siga al tipo y no al
    // tamaño. porRegion: las 16 SEREMIs sin el filtro de región (el gráfico
    // marca la elegida, como en el resto del panel).
    var tipos = [];
    c.ft.forEach(function (x) { if (x.tipoOtorgante && tipos.indexOf(x.tipoOtorgante) < 0) tipos.push(x.tipoOtorgante); });
    tipos.sort();
    var porTipo = tipos.map(function (t) {
      var fs = ftVigentes.filter(function (x) { return x.tipoOtorgante === t; });
      return { tipo: t, n: fs.length, monto: fs.reduce(function (a, x) { return a + (x.monto || 0); }, 0) };
    });
    var porRegion = D.regiones.map(function () { return { n: 0, monto: 0 }; });
    c.ft.forEach(function (x) {
      if (x.vigente && (!fm || fm[x.materia] === true) && pasaTipo(x)) { porRegion[x.r].n++; porRegion[x.r].monto += x.monto || 0; }
    });
    var limite = null, vencen3m = 0;
    if (c.corte) {
      var fines = ftVigentes.map(function (x) { return x.fin; }).filter(Boolean);
      // «Vencen en los próximos 3 meses»: término hasta el fin del tercer mes
      // después del del corte (con corte 30-11-2026, hasta el 28-02-2027).
      var m = +c.corte.slice(5, 7) + 3, ya = +c.corte.slice(0, 4) + (m > 12 ? 1 : 0);
      m = m > 12 ? m - 12 : m;
      limite = ya + '-' + (m < 10 ? '0' : '') + m + '-31';
      vencen3m = fines.filter(function (d) { return d <= limite; }).length;
    }
    return {
      corte: c.corte, materias: c.materias, tipos: tipos,
      kpi: { vigentes: ftVigentes.length, monto: montoVigentes, tramite: tramite.length, porEstado: porEstado,
             vencen3m: vencen3m, limite3m: limite },
      ft: ft, ftVigentes: ftVigentes, tramite: tramite,
      porTipo: porTipo, porRegion: porRegion
    };
  }

  // Serie mensual de Gestión de Bienes para el gráfico
  // de evolución. Mismos filtros que bienes() (región y trámites); devuelve
  // ingresados y finalizados de cada mes de f.desde a f.hasta.
  function bienesSerie(D, f) {
    var g = D.gestion, ms = g.meses;
    var i0 = ms.indexOf(f.desde), i1 = ms.indexOf(f.hasta);
    var fr = f.region == null ? -1 : D.regiones.map(function (x) { return x.codigo; }).indexOf(f.region);
    var ft = null;
    if (f.tramites && f.tramites.length) {
      ft = {};
      f.tramites.forEach(function (nombre) {
        var j = g.tramites.map(function (x) { return x.nombre; }).indexOf(nombre);
        if (j >= 0) ft[j] = true;
      });
    }
    var n = i1 - i0 + 1, ing = new Array(n).fill(0), fin = new Array(n).fill(0);
    for (var i = 0; i < g.cubo.length; i += 6) {
      var m = g.cubo[i];
      if (m < i0 || m > i1) continue;
      if (fr !== -1 && g.cubo[i + 1] !== fr) continue;
      if (ft && !ft[g.cubo[i + 2]]) continue;
      ing[m - i0] += g.cubo[i + 3];
      fin[m - i0] += g.cubo[i + 4];
    }
    return { meses: ms.slice(i0, i1 + 1), ing: ing, fin: fin };
  }

  // -------------------------------------------------------- §2.4b gestión DCPR
  // El informe del DCPR publica cifras acumuladas en el año, así que la
  // variación respecto al periodo anterior es cuánto creció el acumulado desde
  // el informe previo. Un mes que el DCPR no publicó por región (null) no se
  // rellena: su variación queda en null. Con r null suma todas las SEREMIs.
  function dcpr(D, r) {
    var d = D.dcpr, u = d.meses.length - 1, t = d.tramitadas;
    function suma(tablas, k) {
      var s = 0;
      for (var j = 0; j < tablas.length; j++) {
        for (var i = 0; i < tablas[j].length; i++) {
          if (r !== null && r !== undefined && i !== r) continue;
          if (tablas[j][i][k] === null) return null;
          s += tablas[j][i][k];
        }
      }
      return s;
    }
    function kpi(tablas) {
      var actual = suma(tablas, u), anterior = u > 0 ? suma(tablas, u - 1) : null;
      return { actual: actual, anterior: anterior,
               delta: actual === null || anterior === null ? null : actual - anterior,
               variacion: variacion(actual, anterior) };
    }
    var x = {
      titulos: kpi([d.titulos.entregados]),
      porEntregar: suma([d.titulos.porEntregar], u),
      tramitadas: kpi([t.positivo, t.negativo, t.tribunales]),
      positivo: kpi([t.positivo]), negativo: kpi([t.negativo]), tribunales: kpi([t.tribunales]),
      enProceso: suma([t.enProceso], u)
    };
    // Sin avance: el acumulado no creció desde el informe anterior. En títulos
    // solo cuenta si había títulos disponibles para entregar; una SEREMI sin
    // títulos listos no tiene nada que entregar.
    x.sinAvanceTramitadas = x.tramitadas.delta !== null && x.tramitadas.delta <= 0;
    x.sinAvanceTitulos = x.titulos.delta !== null && x.titulos.delta <= 0 && x.porEntregar > 0;
    return x;
  }

  function estadoDcpr(x) {
    var n = (x.sinAvanceTramitadas ? 1 : 0) + (x.sinAvanceTitulos ? 1 : 0);
    return n === 2 ? 'critico' : n ? 'alerta' : 'bueno';
  }

  // --------------------------------------- Gestión Regularización («Flujos»)
  // extraer.py ya entrega cada campo acumulado por región, año a la fecha
  // contra el mismo tramo del año anterior — salvo «proceso», que es una foto
  // al corte (casos abiertos), no algo que tenga sentido sumar mes a mes dos
  // veces. Con r null suma las 16 SEREMIs; si alguna fila no tiene anterior
  // (fuente sin ese mes el año pasado), la variación del total queda null en
  // vez de una cifra a medias.
  // Con `rango` ({desde, hasta}) y la serie mensual de «Flujos»
  // (D.regularizacion.serie), las mismas medidas para cualquier tramo contra
  // el mismo tramo del año anterior: resoluciones y CBR se suman, casos en
  // proceso es la foto del último mes. Si falta un mes, la cifra es null.
  function regularizacionRango(D, r, rango) {
    var S = D.regularizacion.serie, idx = {};
    S.meses.forEach(function (k, i) { idx[k] = i; });
    var regiones = r === null || r === undefined ? S.campos.cbr.map(function (_, i) { return i; }) : [r];
    function menos12(k) { return (+k.slice(0, 4) - 1) + k.slice(4); }
    var ms = S.meses.filter(function (k) { return k >= rango.desde && k <= rango.hasta; });
    var msAnt = ms.map(menos12).filter(function (k) { return k in idx; });
    // n: cuántos meses tiene que haber; si falta alguno en la serie, null.
    function suma(campos, meses, n) {
      if (!meses.length || meses.length !== n) return null;
      var t = 0;
      for (var c = 0; c < campos.length; c++) for (var j = 0; j < regiones.length; j++) for (var m = 0; m < meses.length; m++) {
        var v = S.campos[campos[c]][regiones[j]][idx[meses[m]]];
        if (v === null) return null;
        t += v;
      }
      return t;
    }
    function med(a, b) { return { actual: a, anterior: b, variacion: a !== null && b !== null ? variacion(a, b) : null }; }
    function flujo(campos) { return med(suma(campos, ms, ms.length), suma(campos, msAnt, ms.length)); }
    var ultimo = ms[ms.length - 1], ultimoAnt = ultimo && menos12(ultimo);
    var out = {
      cbr: flujo(['cbr']),
      proceso: med(ultimo ? suma(['proceso'], [ultimo], 1) : null, ultimoAnt in idx ? suma(['proceso'], [ultimoAnt], 1) : null),
      positivas: flujo(['resAPos', 'resBPos', 'resCPos']), negativas: flujo(['resANeg', 'resBNeg', 'resCNeg'])
    };
    ['A', 'B', 'C'].forEach(function (t) {
      out['res' + t] = flujo(['res' + t + 'Pos', 'res' + t + 'Neg']);
      out['res' + t + 'Pos'] = flujo(['res' + t + 'Pos']);
      out['res' + t + 'Neg'] = flujo(['res' + t + 'Neg']);
    });
    return out;
  }

  function regularizacion(D, r, rango) {
    if (rango && D.regularizacion.serie) return regularizacionRango(D, r, rango);
    var filas = D.regularizacion.filas;
    var todas = r === null || r === undefined;
    function medida(campo) {
      var actual = 0, anterior = 0, hayAnterior = true;
      filas.forEach(function (f) {
        if (!todas && f.r !== r) return;
        actual += f[campo].actual;
        if (f[campo].anterior === null) hayAnterior = false;
        else anterior += f[campo].anterior;
      });
      return { actual: actual, anterior: hayAnterior ? anterior : null,
               variacion: hayAnterior ? variacion(actual, anterior) : null };
    }
    return {
      cbr: medida('cbr'), proceso: medida('proceso'),
      positivas: medida('positivas'), negativas: medida('negativas'),
      resA: medida('resA'), resB: medida('resB'), resC: medida('resC'),
      resAPos: medida('resAPos'), resANeg: medida('resANeg'),
      resBPos: medida('resBPos'), resBNeg: medida('resBNeg'),
      resCPos: medida('resCPos'), resCNeg: medida('resCNeg')
    };
  }

  // Eficiencia por abogado (Resumen ejecutivo del DCPR): resoluciones
  // generadas ÷ abogados de dotación, por tipo (A, B, C) y en total. Es del año
  // a la fecha, sin comparar con el año anterior: la dotación es una foto
  // actual y dividir el año pasado por ella no tendría sentido. Sin abogados
  // registrados la razón es null, nunca 0 ni Infinity.
  function eficiencia(D, r, rango) {
    var filas = D.regularizacion.filas;
    var todas = r === null || r === undefined;
    var abogados = 0, tipo = { A: 0, B: 0, C: 0 };
    filas.forEach(function (f) {
      if (!todas && f.r !== r) return;
      abogados += f.abogados;
      tipo.A += f.resA.actual; tipo.B += f.resB.actual; tipo.C += f.resC.actual;
    });
    if (rango && D.regularizacion.serie) {   // Resoluciones del tramo elegido
      var g = regularizacionRango(D, r, rango);
      tipo = { A: g.resA.actual || 0, B: g.resB.actual || 0, C: g.resC.actual || 0 };
    }
    function razon(n) { return abogados > 0 ? n / abogados : null; }
    var total = tipo.A + tipo.B + tipo.C;
    return {
      abogados: abogados, resoluciones: total, razon: razon(total),
      tipos: ['A', 'B', 'C'].map(function (t) {
        return { tipo: t, resoluciones: tipo[t], razon: razon(tipo[t]) };
      })
    };
  }

  // -------------------------------------------------- §2.5 gobierno en terreno
  // Una quincena cierra el día 15 (Q1) o el último del mes (Q2). La que no ha
  // cerrado a `hoy` no cuenta como «sin reportar»: es la trampa 1 de CLAUDE.md,
  // el periodo en curso nunca entra en el semáforo.
  function finQuincena(q) {
    var a = +q.slice(0, 4), m = +q.slice(5, 7);
    return q.slice(-1) === '1' ? Date.UTC(a, m - 1, 15) / 864e5 : Date.UTC(a, m, 0) / 864e5;
  }

  function terreno(D, r) {
    var ultima = D.terreno.quincenas.length - 1, hoy = dia(D.hoy);
    var cerrada = ultima;
    while (cerrada >= 0 && finQuincena(D.terreno.quincenas[cerrada]) >= hoy) cerrada--;
    var salidas = D.terreno.salidas.filter(function (s) {
      return r === null || r === undefined || s.r === r;
    });
    var comunas = {}, actores = {}, reportadas = {};
    salidas.forEach(function (s) {
      comunas[s.comuna] = (comunas[s.comuna] || 0) + 1;
      s.actores.forEach(function (a) { actores[a] = (actores[a] || 0) + 1; });
      reportadas[s.q] = true;
    });
    var sinReportar = 0;
    for (var q = cerrada; q >= 0 && !reportadas[q]; q--) sinReportar++;
    return {
      salidas: salidas,
      comunas: comunas,
      nComunas: Object.keys(comunas).length,
      actores: actores,
      sinReportar: sinReportar,
      enCurso: cerrada < ultima,
      ultima: salidas.filter(function (s) { return s.q === ultima; })
    };
  }

  function estadoTerreno(t) {
    if (t.sinReportar > REGLAS.quincenasSinReportar) return 'critico';
    if (t.sinReportar > 0) return 'alerta';
    return 'bueno';
  }

  // -------------------------------------------------------------- semáforo
  // Una fila por SEREMI con el estado de las cinco dimensiones. Cada celda
  // compara a la SEREMI con su meta o consigo misma en el periodo anterior:
  // ninguna sale de comparar SEREMIs entre sí.
  function semaforo(D) {
    return D.regiones.map(function (reg, r) {
      // Catastro, terreno y oficios son opcionales: extraer.py no los publica
      // (10-11 y 25-11-2026), y sin bloque no entran al «peor estado».
      var fc = cdc(D, r), fo = D.oficios ? oficios(D, r) : null, fk = D.catastro ? catastro(D, r) : null;
      var fg = bienes(D, { region: reg.codigo, tramites: null }), fd = dcpr(D, r), ft = D.terreno ? terreno(D, r) : null;
      var celdas = {
        cdc: estadoCdc(fc),
        gestion: estadoGestion(fg),
        dcpr: estadoDcpr(fd)
      };
      if (fo) celdas.oficios = estadoOficios(fo);
      if (ft) celdas.terreno = estadoTerreno(ft);
      if (fk) celdas.catastro = estadoCatastro(fk);
      var peorEstado = 'bueno';
      Object.keys(celdas).forEach(function (k) { peorEstado = peor(peorEstado, celdas[k]); });
      return {
        r: r, codigo: reg.codigo, nombre: reg.nombre,
        celdas: celdas, peor: peorEstado,
        detalle: { cdc: fc, oficios: fo, catastro: fk, gestion: fg, dcpr: fd, terreno: ft }
      };
    });
  }

  // Las alertas que el Gabinete tiene que mirar primero, con su motivo escrito.
  // El texto sale armado de aquí porque es parte de la regla, no del dibujo: si
  // una alerta no puede explicarse en una línea, el umbral está mal puesto.
  function cl(n, d) {
    return Number(n).toLocaleString('es-CL', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
  }
  function alertas(filas) {
    var out = [];
    filas.forEach(function (f) {
      var c = f.detalle.cdc;
      if (f.celdas.cdc !== 'bueno') {
        out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.cdc, dimension: 'CDC',
                   texto: 'Cumplimiento global ' + cl(c.global * 100, 1) + ' %; ' + c.bajo.length +
                          ' de ' + c.indicadores.length + ' indicadores bajo ' +
                          cl(REGLAS.cdcAlerta * 100) + ' %' });
      }
      var d = f.detalle.dcpr;
      if (d.sinAvanceTramitadas) {
        out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.dcpr, dimension: 'DCPR',
                   texto: 'Ninguna solicitud tramitada desde el informe anterior' });
      }
      if (d.sinAvanceTitulos) {
        out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.dcpr, dimension: 'DCPR',
                   texto: 'Ningún título entregado desde el informe anterior, con ' +
                          cl(d.porEntregar) + ' disponible(s) para entregar' });
      }
      if (f.detalle.oficios && f.detalle.oficios.viejos) {
        out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.oficios, dimension: 'Oficios',
                   texto: f.detalle.oficios.viejos + ' oficio(s) sin responder hace ' +
                          REGLAS.oficioViejo + ' días o más; el más antiguo lleva ' +
                          cl(f.detalle.oficios.esperaMaxima, 0) + ' días' });
      }
      // Catastro no genera alertas: sigue con datos de ejemplo y sin umbral
      // acordado con Gabinete (ver Resumen, tabla «Estado por SEREMI y
      // dimensión», donde va marcado «informativo»). `celdas.catastro` se
      // sigue calculando (lo usa `peor`), solo no alimenta esta lista.
      f.detalle.gestion.porTramite.forEach(function (g) {
        if (g.fin.variacion !== null && g.fin.variacion < REGLAS.caidaMes) {
          out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.gestion, dimension: 'Bienes',
                     texto: g.nombre + ': finalizados bajaron ' + cl(Math.abs(g.fin.variacion) * 100, 1) +
                            ' % respecto al mismo periodo de ' + f.detalle.gestion.anioAnterior });
        }
      });
      if (f.detalle.terreno && f.detalle.terreno.sinReportar) {
        out.push({ r: f.r, seremi: f.nombre, estado: f.celdas.terreno, dimension: 'Terreno',
                   texto: f.detalle.terreno.sinReportar + ' quincena(s) sin reportar gobierno en terreno' });
      }
    });
    var orden = { critico: 0, alerta: 1, bueno: 2 };
    out.sort(function (a, b) {
      // Desempate de norte a sur, como todo el panel: el orden alfabético
      // parecía un criterio más.
      return orden[a.estado] - orden[b.estado] || a.r - b.r;
    });
    return out;
  }

  // ------------------------------------------------------------------ mapa
  // Cortes naturales de Fisher-Jenks, copiados de Panel-Autoridades-fuente/agregar.js:
  // los quintiles dejan a la Metropolitana en la misma clase que regiones muy
  // menores. Con 16 valores el cálculo exacto es instantáneo.
  function cortes(valores, k) {
    var v = valores.filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    var n = v.length, i, j, c;
    k = Math.min(k, n);
    if (k < 2) return [];
    var s = [0], s2 = [0];
    for (i = 0; i < n; i++) { s.push(s[i] + v[i]); s2.push(s2[i] + v[i] * v[i]); }
    var dispersion = function (a, b) {
      var t = s[b + 1] - s[a];
      return s2[b + 1] - s2[a] - t * t / (b - a + 1);
    };
    var costo = [[]], inicio = [[]];
    for (j = 0; j < n; j++) { costo[0][j] = dispersion(0, j); inicio[0][j] = 0; }
    for (c = 1; c < k; c++) {
      costo[c] = []; inicio[c] = [];
      for (j = c; j < n; j++) {
        costo[c][j] = Infinity;
        for (i = c; i <= j; i++) {
          var x = costo[c - 1][i - 1] + dispersion(i, j);
          if (x < costo[c][j]) { costo[c][j] = x; inicio[c][j] = i; }
        }
      }
    }
    var comienzos = [];
    for (c = k - 1, j = n - 1; c > 0; c--) { comienzos.unshift(inicio[c][j]); j = inicio[c][j] - 1; }
    return comienzos.map(function (a) { return redondo(v[a - 1], v[a]); });
  }
  // La cifra con menos dígitos significativos en [a, b): 697 y 755 dan 700.
  function redondo(a, b) {
    for (var d = 1; d < 10; d++) {
      var e = Math.pow(10, Math.floor(Math.log(b) / Math.LN10) - d + 1);
      var x = Math.ceil(a / e) * e;
      if (x < b) return x;
    }
    return a;
  }

  var api = {
    REGLAS: REGLAS, dia: dia, mediana: mediana, variacion: variacion,
    cdc: cdc, estadoCumpl: estadoCumpl, oficios: oficios, catastro: catastro,
    oficiosMatriz: oficiosMatriz, oficiosPuntos: oficiosPuntos, oficiosRitmo: oficiosRitmo,
    alertaEspera: alertaEspera,
    participacion: participacion, bienes: bienes, bienesSerie: bienesSerie, dcpr: dcpr, terreno: terreno,
    presupuestoSeremi: presupuestoSeremi, presupuestoRegiones: presupuestoRegiones,
    regularizacion: regularizacion, eficiencia: eficiencia, convenios: convenios,
    semaforo: semaforo, alertas: alertas, cortes: cortes
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.AGG = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
