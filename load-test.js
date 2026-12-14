
const URL = 'http://127.0.0.1:3000/api/public/services';

const REQUESTS = 200;
const CONCURRENCY = 10;

let nextId = 0;
let failures = 0;

const timings = [];
const start = performance.now();

async function worker() {
    while (true) {
        const id = nextId++;

        if (id >= REQUESTS) return;

        const begin = performance.now();

        try {
            const response = await fetch(URL, {
                signal: AbortSignal.timeout(10000)
            });

            await response.arrayBuffer();

            if (!response.ok) {
                failures++;
            }

        } catch (err) {
            failures++;
        }

        timings.push(performance.now() - begin);
    }
}

async function runTest() {
    await Promise.all(
        Array.from(
            { length: CONCURRENCY },
            () => worker()
        )
    );

    const duration = (performance.now() - start) / 1000;

    const sorted = timings.sort((a, b) => a - b);

    const average = sorted.reduce(
        (sum, time) => sum + time,
        0
    ) / sorted.length;

    const percentile = percent => {
        const index = Math.min(
            sorted.length - 1,
            Math.ceil(percent * sorted.length) - 1
        );

        return sorted[index];
    };

    console.log('================================');
    console.log('MIRRA PHOTOS - LOAD TEST');
    console.log('================================');

    console.log('Cereri:', REQUESTS);
    console.log('Cereri simultane:', CONCURRENCY);
    console.log('Reușite:', REQUESTS - failures);
    console.log('Erori:', failures);

    console.log(
        'Durată totală:',
        duration.toFixed(2),
        'secunde'
    );

    console.log(
        'Timp mediu:',
        average.toFixed(2),
        'ms'
    );

    console.log(
        'P50:',
        percentile(0.50).toFixed(2),
        'ms'
    );

    console.log(
        'P95:',
        percentile(0.95).toFixed(2),
        'ms'
    );

    console.log(
        'Cereri/secundă:',
        (REQUESTS / duration).toFixed(1)
    );
}

runTest();
