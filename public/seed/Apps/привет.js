// JavaScript в песочнице Nimbus. console.log печатает сюда.
const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));
console.log('Числа Фибоначчи:', Array.from({ length: 15 }, (_, i) => fib(i)).join(', '));
console.log('Сейчас:', new Date().toLocaleString('ru-RU'));
