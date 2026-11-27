const KUNNA_URL = process.env.KUNNA_URL;
const TOKEN = process.env.TOKEN;

// Identificador del contador
const ALIAS = process.env.KUNNA_ALIAS;

// Calcular el rango temporal (targetDate)
function getTimeRange() {
    // Si son más de las 23, predecimos mañana, si no predecimos hoy
    const now = new Date();
    const predictionDate = new Date(now);

    if (now.getHours() >= 23) {
        predictionDate.setDate(predictionDate.getDate() + 1);
    }
    predictionDate.setHours(0, 0, 0, 0);

    // time_end = target date - 1
    const timeEnd = new Date(predictionDate);
    timeEnd.setDate(timeEnd.getDate() - 1);
    timeEnd.setHours(23, 59, 59, 999);

    // time_start = time_end - 3
    const timeStart = new Date(timeEnd);
    timeStart.setDate(timeStart.getDate() - 3);
    timeStart.setHours(0, 0, 0, 0);

    return {
        start: timeStart,
        end: timeEnd,
        predictionDate
    };
}

/**
 * Llama a Kunna con un rango [timeStart, timeEnd]
 * y devuelve el objeto { columns, values }.
 */
async function fetchKunna(timeStart, timeEnd) {
    const url = KUNNA_URL;

    const headers = {
        "Content-Type": "application/json",
        "x-token-open-api": TOKEN
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        aggregation: {
            operations: "sum",
            interval_minutes: 1440,
            group_by: "device_id"
        },
        filters: [
            {
                field: "device_id",
                values: [ALIAS]
            },
            {
                field: "magnitude",
                values: ["electricityfacility"]
            }
        ],
        export_format: "json"
    };

    const response = await fetch(url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    const json = await response.json();
    const records = json?.data?.records;

    if (!Array.isArray(records)) {
        throw new Error("KUNNA_INVALID_RESULT");
    }

    const columns = records.length > 0 ? Object.keys(records[0]) : [];
    const values = records.map(row => columns.map(c => row[c]));

    return { columns, values };
}

function processMeasurements(data) {
    // Extraer los registros de la respuesta.
    const { columns, values } = data;
    const timestampIndex = columns.indexOf("timestamp");
    const valueIndex = columns.indexOf("value");

    // Transformar los registros.
    const measurements = values.map(row => ({
        timestamp: new Date(row[timestampIndex]),
        consumption: Number(row[valueIndex])
    }));

    // Ordenar cronológicamente.
    measurements.sort((a, b) => b.timestamp - a.timestamp);

    // Validar que tenemos los tres días necesarios.
    if (measurements.length < 3) {
        throw new Error("No hay suficientes medidas para calcular las features");
    }

    // Devolver las tres medidas más recientes.
    return measurements.slice(0, 3);
}

function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getHours();
    const dia_semana = (predictionDate.getDay() + 6) % 7;
    const mes = predictionDate.getMonth() + 1;
    const dia_mes = predictionDate.getDate();

    return [
        consumo_t,
        consumo_t_1,
        consumo_t_2,
        hora,
        dia_semana,
        mes,
        dia_mes
    ];
}

async function acquireSample() {
    // TODO 1: Obtener los datos desde KUNNA.
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);

    // TODO 2: Procesar los datos recibidos.
    const measurements = processMeasurements(data);

    // TODO 3: Construir el vector de siete features.
    const features = buildFeatures(
        measurements,
        timeRange.predictionDate
    );

    // TODO 4: Devolver la muestra completa para persistencia.
    return {
        source: "KUNNA",
        deviceId: process.env.KUNNA_ALIAS,
        magnitude: "electricityfacility",
        metric: "kWh",
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements: measurements,
        features: features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample
};