"""Create a harmless vision fixture whose PNG data exceeds the former chat socket limit."""
from pathlib import Path
import argparse,struct,zlib
p=argparse.ArgumentParser(description=__doc__);p.add_argument('output',type=Path);args=p.parse_args()
def chunk(kind,data):
    return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
row=b'\0'+bytes([239,30,30])*100+bytes([20,190,30])*100+bytes([25,60,235])*100
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',300,100,8,2,0,0,0))+chunk(b'tEXt',b'Fixture\0'+b'x'*72000)+chunk(b'IDAT',zlib.compress(row*100))+chunk(b'IEND',b'')
args.output.write_bytes(png)
print(f'Created {len(png)}-byte PNG: red, green, blue panels.')
