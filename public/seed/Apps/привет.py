# Python прямо в Nimbus (Pyodide). Нажми ▶ в Заметках или открой файл двойным тапом.
import sys, math, random

print(f"Python {sys.version.split()[0]} работает в песочнице Nimbus")
print()
for y in range(-6, 7):
    row = ""
    for x in range(-24, 25):
        row += "█" if (x / 2) ** 2 + y ** 2 <= 36 and random.random() > .15 else " "
    print(row)
print()
print("π ≈", round(math.pi, 6))
