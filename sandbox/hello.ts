// Hello from Gemini Code Studio!
// Try running this file by switching to the 'Code' tab and clicking 'Run'

const message: string = "Remote execution is working!";
console.log(message);

function fibonacci(n: number): number {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

console.log("Fibonacci(10):", fibonacci(10));
