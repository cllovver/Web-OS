// JavaScript in the Nimbus sandbox. console.log prints here.
const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));
console.log('Fibonacci numbers:', Array.from({ length: 15 }, (_, i) => fib(i)).join(', '));
console.log('Now:', new Date().toLocaleString('en-US'));
